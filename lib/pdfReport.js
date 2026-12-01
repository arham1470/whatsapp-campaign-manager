const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const puppeteer = require('puppeteer');
const { getAiConfig, isChatPaused } = require('./aiStore');

const browserCandidates = [
  process.env.PUPPETEER_EXECUTABLE_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
].filter(Boolean);

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>'"]/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[ch]
  ));
}

function formatDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function sortPriority(list) {
  const rank = (c) => {
    if (c.needsHuman) return 0;
    if (c.leadStage === 'ready_to_register') return 1;
    if (c.leadStage === 'interested') return 2;
    return 3;
  };
  return (list || []).slice().sort((a, b) => {
    const rDiff = rank(a) - rank(b);
    if (rDiff !== 0) return rDiff;
    return new Date(b.lastMessageAt || b.updatedAt || 0) - new Date(a.lastMessageAt || a.updatedAt || 0);
  });
}

function getLogoDataUri() {
  const logoPath = path.join(__dirname, '..', 'public', 'assets', 'logo-only.png');
  if (!fs.existsSync(logoPath)) return '';
  try {
    const b64 = fs.readFileSync(logoPath).toString('base64');
    return `data:image/png;base64,${b64}`;
  } catch {
    return '';
  }
}

function buildConditionMeta(convo) {
  const labels = {
    needs_human: 'Needs Human',
    ready_to_register: 'Ready to Register',
    interested: 'Interested',
    inquiring: 'Inquiring',
    new: 'New',
    dismissed: 'Dismissed',
  };
  const key = convo?.needsHuman ? 'needs_human' : convo?.leadStage || 'new';
  return {
    key,
    label: labels[key] || key,
    paused: isChatPaused(convo),
  };
}

/** Build the A4 print-ready HTML document for the WhatsApp AI Lead Summary Report. */
function buildLeadReportHtml({ conversations, campusName = '', filterLabel = 'All Inquiries' }) {
  const sorted = sortPriority(conversations);
  const totalCount = sorted.length;
  const needsHumanCount = sorted.filter((c) => c.needsHuman).length;
  const hotCount = sorted.filter(
    (c) => c.leadStage === 'interested' || c.leadStage === 'ready_to_register'
  ).length;
  const repliedCount = sorted.filter((c) => Boolean(c.lastAiReplyAt)).length;
  const logoUri = getLogoDataUri();
  const generatedAt = formatDateTime(new Date().toISOString());

  const rowsHtml = sorted.length
    ? sorted
        .map((c, idx) => {
          const cond = buildConditionMeta(c);
          const lastUser = [...(c.messages || [])].reverse().find((m) => m.role === 'user');
          const summary =
            (c.summary && c.summary.trim()) ||
            (lastUser ? lastUser.text.slice(0, 160) : 'No messages recorded');
          const msgCount = Array.isArray(c.messages) ? c.messages.length : 0;
          const botReply = c.lastAiReplyAt ? formatDateTime(c.lastAiReplyAt) : 'Waiting';
          const lastActive = formatDateTime(c.lastMessageAt);

          return `
            <tr>
              <td class="col-num">${idx + 1}</td>
              <td class="col-student">
                <div class="student-name">${escapeHtml(c.name || c.phone || 'Unknown')}</div>
                <div class="student-phone">+${escapeHtml(c.phone || '')}</div>
                ${c.campaignContext ? '<span class="mini-tag">Campaign Reply</span>' : ''}
              </td>
              <td class="col-course">${escapeHtml(c.interestedCourse || 'General')}</td>
              <td class="col-summary">
                <div class="summary-text">${escapeHtml(summary)}</div>
                <div class="meta-sub">${msgCount} message${msgCount === 1 ? '' : 's'} · Active ${escapeHtml(lastActive)}</div>
              </td>
              <td class="col-reply">${escapeHtml(botReply)}</td>
              <td class="col-cond">
                <span class="pill pill-${escapeHtml(cond.key)}">${escapeHtml(cond.label)}</span>
                ${cond.paused ? '<span class="mini-tag paused">AI Paused</span>' : ''}
                ${
                  c.needsHuman && c.needsHumanReason
                    ? `<div class="reason-note">${escapeHtml(c.needsHumanReason)}</div>`
                    : ''
                }
              </td>
            </tr>
          `;
        })
        .join('')
    : `
      <tr>
        <td colspan="6" class="empty-cell">No student inquiries match the selected criteria.</td>
      </tr>
    `;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>WhatsApp AI Lead Summary Report</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 15mm 13mm 17mm 13mm;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, Arial, sans-serif;
      color: #0f172a;
      background: #ffffff;
      font-size: 9.5pt;
      line-height: 1.42;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .report-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      padding-bottom: 12px;
      border-bottom: 2px solid #059669;
      margin-bottom: 14px;
    }
    .brand-row {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .brand-logo {
      width: 34px;
      height: 34px;
      border-radius: 8px;
      object-fit: contain;
      background: #ecfdf5;
      padding: 4px;
      border: 1px solid #a7f3d0;
    }
    .eyebrow {
      font-size: 7.5pt;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: #059669;
      margin: 0 0 2px;
    }
    h1 {
      font-size: 15pt;
      margin: 0;
      color: #0f172a;
      font-weight: 700;
    }
    .header-meta {
      text-align: right;
      font-size: 8pt;
      color: #475569;
      line-height: 1.5;
    }
    .header-meta strong {
      color: #0f172a;
    }
    .kpi-strip {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 10px;
      margin-bottom: 14px;
    }
    .kpi-box {
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 9px 11px;
      background: #f8fafc;
    }
    .kpi-box.alert {
      background: #fffbeb;
      border-color: #fde68a;
    }
    .kpi-label {
      font-size: 7.5pt;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: #64748b;
      font-weight: 600;
    }
    .kpi-value {
      font-size: 15pt;
      font-weight: 700;
      color: #0f172a;
      margin-top: 2px;
      font-variant-numeric: tabular-nums;
    }
    .kpi-box.alert .kpi-value {
      color: #b45309;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
    }
    thead {
      display: table-header-group;
    }
    th {
      background: #0f172a;
      color: #ffffff;
      text-align: left;
      font-size: 7.8pt;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      padding: 8px 8px;
      border: 1px solid #0f172a;
    }
    td {
      padding: 8px 8px;
      border-bottom: 1px solid #e2e8f0;
      border-left: 1px solid #f1f5f9;
      border-right: 1px solid #f1f5f9;
      vertical-align: top;
      word-wrap: break-word;
      overflow-wrap: break-word;
    }
    tbody tr:nth-child(even) {
      background: #f8fafc;
    }
    tbody tr {
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .col-num { width: 5%; text-align: center; color: #64748b; font-weight: 600; }
    .col-student { width: 19%; }
    .col-course { width: 16%; font-weight: 500; color: #1e293b; }
    .col-summary { width: 30%; }
    .col-reply { width: 13%; font-size: 8pt; color: #334155; }
    .col-cond { width: 17%; }
    .student-name { font-weight: 700; color: #0f172a; font-size: 8.8pt; }
    .student-phone { font-size: 7.8pt; color: #475569; margin-top: 1px; }
    .summary-text { font-size: 8.4pt; color: #1e293b; line-height: 1.38; }
    .meta-sub { font-size: 7.3pt; color: #64748b; margin-top: 3px; }
    .pill {
      display: inline-block;
      padding: 2px 7px;
      border-radius: 999px;
      font-size: 7.2pt;
      font-weight: 700;
      letter-spacing: 0.02em;
    }
    .pill-needs_human, .pill-ready_to_register { background: #fef3c7; color: #92400e; border: 1px solid #fcd34d; }
    .pill-interested { background: #dcfce7; color: #166534; border: 1px solid #86efac; }
    .pill-inquiring, .pill-new { background: #e0f2fe; color: #0369a1; border: 1px solid #7dd3fc; }
    .pill-dismissed { background: #f1f5f9; color: #475569; border: 1px solid #cbd5e1; }
    .mini-tag {
      display: inline-block;
      margin-top: 3px;
      padding: 1px 5px;
      border-radius: 4px;
      font-size: 6.8pt;
      font-weight: 600;
      background: #ecfdf5;
      color: #047857;
      border: 1px solid #a7f3d0;
    }
    .mini-tag.paused {
      background: #f1f5f9;
      color: #475569;
      border-color: #cbd5e1;
    }
    .reason-note {
      font-size: 7.3pt;
      color: #b45309;
      margin-top: 3px;
      line-height: 1.3;
    }
    .empty-cell {
      text-align: center;
      padding: 28px;
      color: #64748b;
    }
  </style>
</head>
<body>
  <header class="report-header">
    <div class="brand-row">
      ${logoUri ? `<img class="brand-logo" src="${logoUri}" alt="Logo" />` : ''}
      <div>
        <p class="eyebrow">${escapeHtml(campusName || 'Campus Admissions')} · WhatsApp AI Ambassador</p>
        <h1>Student Inquiry &amp; Lead Summary Report</h1>
      </div>
    </div>
    <div class="header-meta">
      <div><strong>Generated:</strong> ${escapeHtml(generatedAt)}</div>
      <div><strong>Scope:</strong> ${escapeHtml(filterLabel)}</div>
    </div>
  </header>

  <section class="kpi-strip">
    <div class="kpi-box">
      <div class="kpi-label">Total Contacts</div>
      <div class="kpi-value">${totalCount}</div>
    </div>
    <div class="kpi-box ${needsHumanCount > 0 ? 'alert' : ''}">
      <div class="kpi-label">Needs Human</div>
      <div class="kpi-value">${needsHumanCount}</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-label">Interested / Ready</div>
      <div class="kpi-value">${hotCount}</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-label">Bot Replied</div>
      <div class="kpi-value">${repliedCount}</div>
    </div>
  </section>

  <table>
    <thead>
      <tr>
        <th class="col-num">#</th>
        <th class="col-student">Student</th>
        <th class="col-course">Course</th>
        <th class="col-summary">Chat Summary</th>
        <th class="col-reply">Bot Reply</th>
        <th class="col-cond">Condition</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
  </table>
</body>
</html>`;
}

/** Generate a printable A4 PDF Buffer from AI conversation leads. */
async function generateLeadsPdfBuffer({
  conversations,
  pupBrowser = null,
  filterLabel = 'All Inquiries',
}) {
  const config = getAiConfig();
  const html = buildLeadReportHtml({
    conversations,
    campusName: config.campusName || 'Campus Admissions',
    filterLabel,
  });

  let browser = null;
  let ownsBrowser = false;
  let tempProfileDir = null;
  let page = null;

  try {
    if (pupBrowser && typeof pupBrowser.newPage === 'function' && pupBrowser.isConnected?.()) {
      browser = pupBrowser;
    } else {
      const executablePath = browserCandidates.find((c) => fs.existsSync(c));
      tempProfileDir = path.join(os.tmpdir(), `wa-pdf-${crypto.randomUUID()}`);
      browser = await puppeteer.launch({
        headless: true,
        userDataDir: tempProfileDir,
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
        ...(executablePath ? { executablePath } : {}),
      });
      ownsBrowser = true;
    }

    page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    const pdfBuffer = await page.pdf({
      format: 'A4',
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: '<div></div>',
      footerTemplate: `
        <div style="width:100%;font-size:8px;color:#64748b;padding:0 13mm;display:flex;justify-content:space-between;font-family:Arial,sans-serif;">
          <span>${escapeHtml(config.campusName || 'Campus Admissions')} — Confidential Lead Summary</span>
          <span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span>
        </div>
      `,
      margin: {
        top: '15mm',
        right: '13mm',
        bottom: '17mm',
        left: '13mm',
      },
    });

    return Buffer.from(pdfBuffer);
  } finally {
    if (page) {
      await page.close().catch(() => {});
    }
    if (ownsBrowser && browser) {
      await browser.close().catch(() => {});
    }
    if (tempProfileDir && fs.existsSync(tempProfileDir)) {
      try {
        fs.rmSync(tempProfileDir, { recursive: true, force: true });
      } catch {
        // Ignore transient Windows file lock during Chrome shutdown
      }
    }
  }
}

module.exports = {
  buildLeadReportHtml,
  generateLeadsPdfBuffer,
};
