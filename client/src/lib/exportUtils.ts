import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import ExcelJS from "exceljs";

interface ExportData {
  title: string;
  subtitle?: string;
  headers: string[];
  rows: (string | number)[][];
  summaryData?: { label: string; value: string | number }[];
}

export function exportToPdf({ title, subtitle, headers, rows, summaryData }: ExportData) {
  const doc = new jsPDF();
  const pageWidth = doc.internal.pageSize.getWidth();
  
  doc.setFontSize(18);
  doc.setTextColor(33, 37, 41);
  doc.text(title, pageWidth / 2, 20, { align: "center" });
  
  if (subtitle) {
    doc.setFontSize(10);
    doc.setTextColor(108, 117, 125);
    doc.text(subtitle, pageWidth / 2, 28, { align: "center" });
  }
  
  let startY = subtitle ? 35 : 30;

  if (summaryData && summaryData.length > 0) {
    doc.setFontSize(12);
    doc.setTextColor(33, 37, 41);
    doc.text("Summary", 14, startY);
    startY += 7;
    
    doc.setFontSize(10);
    summaryData.forEach((item) => {
      doc.setTextColor(108, 117, 125);
      doc.text(`${item.label}: `, 14, startY);
      doc.setTextColor(33, 37, 41);
      doc.text(String(item.value), 60, startY);
      startY += 6;
    });
    startY += 5;
  }

  if (rows.length > 0) {
    autoTable(doc, {
      head: [headers],
      body: rows.map(row => row.map(cell => String(cell))),
      startY,
      theme: "striped",
      headStyles: {
        fillColor: [37, 99, 235],
        textColor: 255,
        fontSize: 9,
        fontStyle: "bold",
      },
      bodyStyles: {
        fontSize: 8,
      },
      alternateRowStyles: {
        fillColor: [248, 250, 252],
      },
    });
  }

  const date = new Date().toLocaleDateString();
  doc.setFontSize(8);
  doc.setTextColor(156, 163, 175);
  doc.text(`Generated on ${date} - VizShift Enterprise`, 14, doc.internal.pageSize.getHeight() - 10);

  const filename = `${title.toLowerCase().replace(/\s+/g, "-")}-${date.replace(/\//g, "-")}.pdf`;
  doc.save(filename);
}

/** One check row on the go-live readiness attestation certificate. */
export interface AttestationCertificateCheck {
  title: string;
  /** Derived owner label ("VizShift verifies" / "Your team confirms" / "—"). */
  ownerLabel: string;
  /** Verified status label ("Ready" / "Warning" / "Awaiting confirmation" / …). */
  statusLabel: string;
  /** Manual sign-off signatory captured by the server, or null for auto checks. */
  signedOffBy: string | null;
  /** Human-readable sign-off timestamp, or null. */
  signedOffAt: string | null;
  /** Optional sign-off note captured by the server. */
  note: string | null;
}

/**
 * A polished, printable go-live readiness attestation certificate built ENTIRELY
 * from the server-issued, 409-gated attestation payload. This is a presentation
 * of the exact server data — it invents nothing. `checksum` is a SHA-256 of the
 * server-issued payload bytes computed by the caller (a content checksum, NOT a
 * server cryptographic signature); pass null when it could not be computed.
 */
export interface AttestationCertificateData {
  /** Issuing platform / deployment identity (e.g. "VizShift"). Not PHI and not
   * data-derived — the product identity that stands behind the attestation. */
  organization: string;
  environment: "production" | "development";
  verdict: string;
  attestedAt: string;
  attestedBy: string | null;
  total: number;
  ready: number;
  acknowledged: number;
  checksum: string | null;
  measuredFidelityLabel: string | null;
  measuredFidelityProven: boolean;
  checks: AttestationCertificateCheck[];
}

export function exportAttestationCertificatePdf(data: AttestationCertificateData) {
  const doc = new jsPDF();
  const pageWidth = doc.internal.pageSize.getWidth();

  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.setTextColor(33, 37, 41);
  doc.text("VizShift — Go-Live Readiness Attestation", pageWidth / 2, 20, { align: "center" });

  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(16, 122, 87);
  doc.text(`Verdict: ${data.verdict}`, pageWidth / 2, 28, { align: "center" });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(108, 117, 125);
  const envLabel =
    data.environment === "production" ? "Production environment" : "Development environment";
  doc.text(envLabel, pageWidth / 2, 34, { align: "center" });

  let y = 44;
  doc.setFontSize(10);
  const meta: [string, string][] = [
    ["Organization", data.organization],
    [
      "Environment",
      data.environment === "production" ? "Production" : "Development",
    ],
    ["Attested at", data.attestedAt],
    ["Attested by", data.attestedBy ?? "—"],
    ["Checks verified", `${data.ready} / ${data.total}`],
    ["Manually acknowledged", String(data.acknowledged)],
  ];
  if (data.measuredFidelityLabel) {
    meta.push([
      "Measured fidelity",
      `${data.measuredFidelityLabel}${
        data.measuredFidelityProven ? "" : " (heuristic estimate — not a measured proof)"
      }`,
    ]);
  }
  for (const [label, value] of meta) {
    doc.setTextColor(108, 117, 125);
    doc.text(`${label}:`, 14, y);
    doc.setTextColor(33, 37, 41);
    doc.text(String(value), 70, y);
    y += 6;
  }
  y += 3;

  doc.setFontSize(10);
  doc.setTextColor(108, 117, 125);
  doc.text("Integrity checksum (SHA-256):", 14, y);
  y += 6;
  doc.setTextColor(33, 37, 41);
  doc.setFontSize(8);
  const checksumText = data.checksum ?? "Checksum unavailable in this browser.";
  for (const line of doc.splitTextToSize(checksumText, pageWidth - 28)) {
    doc.text(line, 14, y);
    y += 5;
  }
  doc.setFontSize(7);
  doc.setTextColor(156, 163, 175);
  const caption =
    "SHA-256 checksum of the server-issued attestation payload. Recompute it over the downloaded JSON evidence bundle to verify this certificate is unaltered — a content checksum, not a server cryptographic signature.";
  for (const line of doc.splitTextToSize(caption, pageWidth - 28)) {
    doc.text(line, 14, y);
    y += 4;
  }
  y += 5;

  autoTable(doc, {
    head: [["Check", "Owner", "Verified status", "Sign-off"]],
    body: data.checks.map((c) => [
      c.title,
      c.ownerLabel,
      c.statusLabel,
      c.signedOffBy
        ? `${c.signedOffBy}${c.signedOffAt ? ` · ${c.signedOffAt}` : ""}${
            c.note ? `\n${c.note}` : ""
          }`
        : "—",
    ]),
    startY: y,
    theme: "striped",
    headStyles: {
      fillColor: [37, 99, 235],
      textColor: 255,
      fontSize: 9,
      fontStyle: "bold",
    },
    bodyStyles: { fontSize: 8 },
    alternateRowStyles: { fillColor: [248, 250, 252] },
  });

  doc.setFontSize(8);
  doc.setTextColor(156, 163, 175);
  doc.text(
    `Generated ${new Date().toLocaleString()} — VizShift Enterprise`,
    14,
    doc.internal.pageSize.getHeight() - 10,
  );

  const day = /^\d{4}-\d{2}-\d{2}/.test(data.attestedAt)
    ? data.attestedAt.slice(0, 10)
    : new Date().toISOString().slice(0, 10);
  doc.save(`vizshift-readiness-attestation-${day}.pdf`);
}

export async function exportToExcel({ title, headers, rows, summaryData }: ExportData) {
  // 2026-05-07 sweep: migrated from `xlsx` (SheetJS prototype-pollution +
  // ReDoS CVEs, no published fix) to `exceljs`. Browser-only, write-side.
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet("Data");

  worksheet.addRow([title]);
  worksheet.addRow([]);

  if (summaryData && summaryData.length > 0) {
    worksheet.addRow(["Summary"]);
    summaryData.forEach((item) => {
      worksheet.addRow([item.label, item.value]);
    });
    worksheet.addRow([]);
  }

  worksheet.addRow(headers);
  rows.forEach((row) => worksheet.addRow(row));

  headers.forEach((header, index) => {
    const maxLength = Math.max(
      header.length,
      ...rows.map((row) => String(row[index] ?? "").length),
    );
    const col = worksheet.getColumn(index + 1);
    col.width = Math.min(Math.max(maxLength + 2, 10), 40);
  });

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const date = new Date().toLocaleDateString().replace(/\//g, "-");
  const filename = `${title.toLowerCase().replace(/\s+/g, "-")}-${date}.xlsx`;
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportToPowerPoint({ title, subtitle, headers, rows, summaryData }: ExportData) {
  const slides: string[] = [];
  
  let titleSlide = `<div style="font-family: system-ui; padding: 60px; background: linear-gradient(135deg, #2563eb 0%, #1e40af 100%); color: white; height: 100%;">
    <h1 style="font-size: 48px; margin-bottom: 20px;">${title}</h1>
    ${subtitle ? `<p style="font-size: 24px; opacity: 0.9;">${subtitle}</p>` : ""}
    <p style="font-size: 18px; margin-top: 40px; opacity: 0.7;">Generated by VizShift Enterprise</p>
  </div>`;
  slides.push(titleSlide);

  if (summaryData && summaryData.length > 0) {
    let summarySlide = `<div style="font-family: system-ui; padding: 40px;">
      <h2 style="font-size: 36px; color: #1e40af; margin-bottom: 30px;">Executive Summary</h2>
      <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 20px;">
        ${summaryData.map(item => `
          <div style="background: #f8fafc; padding: 20px; border-radius: 8px; border-left: 4px solid #2563eb;">
            <p style="color: #64748b; font-size: 14px; margin-bottom: 8px;">${item.label}</p>
            <p style="font-size: 28px; font-weight: bold; color: #1e293b;">${item.value}</p>
          </div>
        `).join("")}
      </div>
    </div>`;
    slides.push(summarySlide);
  }

  const rowsPerSlide = 8;
  for (let i = 0; i < rows.length; i += rowsPerSlide) {
    const slideRows = rows.slice(i, i + rowsPerSlide);
    let dataSlide = `<div style="font-family: system-ui; padding: 30px;">
      <h2 style="font-size: 28px; color: #1e40af; margin-bottom: 20px;">Data Overview${rows.length > rowsPerSlide ? ` (${Math.floor(i / rowsPerSlide) + 1}/${Math.ceil(rows.length / rowsPerSlide)})` : ""}</h2>
      <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
        <thead>
          <tr style="background: #2563eb; color: white;">
            ${headers.map(h => `<th style="padding: 12px 8px; text-align: left;">${h}</th>`).join("")}
          </tr>
        </thead>
        <tbody>
          ${slideRows.map((row, idx) => `
            <tr style="background: ${idx % 2 === 0 ? "#ffffff" : "#f8fafc"};">
              ${row.map(cell => `<td style="padding: 10px 8px; border-bottom: 1px solid #e2e8f0;">${cell}</td>`).join("")}
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>`;
    slides.push(dataSlide);
  }

  const htmlContent = `<!DOCTYPE html>
<html>
<head>
  <title>${title} - Presentation</title>
  <style>
    @page { size: landscape; margin: 0; }
    @media print {
      .slide { page-break-after: always; height: 100vh; }
      .slide:last-child { page-break-after: avoid; }
    }
    body { margin: 0; padding: 0; }
    .slide { width: 100%; height: 100vh; box-sizing: border-box; }
  </style>
</head>
<body>
  ${slides.map(slide => `<div class="slide">${slide}</div>`).join("\n")}
</body>
</html>`;

  const blob = new Blob([htmlContent], { type: "text/html" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const date = new Date().toLocaleDateString().replace(/\//g, "-");
  a.href = url;
  a.download = `${title.toLowerCase().replace(/\s+/g, "-")}-${date}.html`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function formatCurrency(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(value);
}

export function formatDate(date: string | Date | null | undefined): string {
  if (!date) return "N/A";
  return new Date(date).toLocaleDateString();
}

export function downloadTextFile(content: string, filename: string, mimeType: string = "text/plain") {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportToHTML(content: string, filename: string) {
  const htmlWrapper = `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${filename.replace('.html', '')}</title>
</head>
<body>
${content}
</body>
</html>`;
  downloadTextFile(htmlWrapper, filename, "text/html");
}

export function exportToMarkdown(content: string, filename: string) {
  downloadTextFile(content, filename, "text/markdown");
}

export function generateResourceContent(resourceId: string, resourceTitle: string, resourceType: string): { content: string; filename: string; mimeType: string } {
  const date = new Date().toLocaleDateString();
  
  const resourceContents: Record<string, { content: string; filename: string; mimeType: string }> = {
    "1": {
      filename: "qlik-to-powerbi-migration-guide.pdf.md",
      mimeType: "text/markdown",
      content: `# Complete Qlik to Power BI Migration Guide

## VizShift Enterprise Migration Documentation
Generated: ${date}

---

## Table of Contents
1. Executive Summary
2. Migration Planning
3. Data Model Conversion
4. Expression Mapping (Qlik to DAX)
5. Security Migration (Section Access to RLS)
6. Visual Conversion
7. Testing & Validation
8. Go-Live Checklist

---

## 1. Executive Summary

This comprehensive guide covers every aspect of migrating from Qlik (QlikView, Qlik Sense) to Microsoft Power BI. Based on 500+ enterprise migrations, this playbook provides proven strategies for successful transitions.

### Key Success Factors
- **Planning**: 40% of migration success depends on thorough planning
- **Data Model**: Proper star schema conversion reduces report complexity by 60%
- **Expression Mapping**: 85% of Qlik expressions have direct DAX equivalents
- **Testing**: Automated regression testing catches 95% of issues before go-live

---

## 2. Migration Planning

### Phase 1: Discovery (Weeks 1-2)
- Inventory all Qlik applications
- Document data sources and connections
- Map user access and security requirements
- Identify critical vs. non-critical dashboards

### Phase 2: Assessment (Weeks 3-4)
- Complexity scoring for each application
- Effort estimation using VizShift Calculator
- Risk assessment and mitigation planning
- Resource allocation and timeline

### Phase 3: Pilot (Weeks 5-8)
- Select 3-5 representative applications
- Complete end-to-end migration
- User acceptance testing
- Document lessons learned

### Phase 4: Execution (Weeks 9-20)
- Wave-based migration (20-30 apps per wave)
- Parallel validation with source systems
- Training and change management
- Production deployment

---

## 3. Data Model Conversion

### Qlik Associative Model → Power BI Star Schema

| Qlik Concept | Power BI Equivalent |
|-------------|---------------------|
| QVD Files | Import/DirectQuery Tables |
| Binary Load | Dataflows |
| Synthetic Keys | Composite Keys |
| Circular References | Bridge Tables |
| Link Tables | Many-to-Many Relationships |

### Best Practices
1. **Denormalize fact tables** - Reduce joins for better performance
2. **Use surrogate keys** - Integer keys perform better than compound keys
3. **Implement date tables** - Central date dimension for time intelligence
4. **Optimize cardinality** - Reduce unique values in relationship columns

---

## 4. Expression Mapping

### Common Qlik to DAX Conversions

| Qlik Expression | DAX Equivalent |
|----------------|----------------|
| Sum(Sales) | SUM('Table'[Sales]) |
| Count(DISTINCT Customer) | DISTINCTCOUNT('Table'[Customer]) |
| If(Condition, True, False) | IF(Condition, True, False) |
| Aggr(Sum(Sales), Customer) | SUMMARIZE + CALCULATE |
| RangeSum(Above(Total Sales, 0, RowNo())) | RUNNING SUM pattern |
| Date#(DateField, 'YYYY-MM-DD') | DATEVALUE(DateField) |
| Dual(Text, Number) | Custom column with FORMAT |

### Complex Pattern: Set Analysis to CALCULATE

**Qlik:**
\`\`\`
Sum({<Year={2024}, Region={'North'}>} Sales)
\`\`\`

**DAX:**
\`\`\`dax
CALCULATE(
    SUM('Sales'[Amount]),
    'Date'[Year] = 2024,
    'Geography'[Region] = "North"
)
\`\`\`

---

## 5. Security Migration

### Section Access → Row-Level Security

**Qlik Section Access:**
\`\`\`
Section Access;
LOAD * INLINE [
    ACCESS, USERID, REDUCTION
    USER, DOMAIN\\User1, Region1
    USER, DOMAIN\\User2, Region2
];
Section Application;
\`\`\`

**Power BI RLS:**
1. Create security role in Power BI Desktop
2. Define DAX filter: \`[Region] = USERPRINCIPALNAME()\`
3. Map users to roles in Power BI Service

### Migration Steps
1. Export Section Access table from Qlik
2. Map USERID to Azure AD UPN
3. Create equivalent RLS roles
4. Test with "View as Role" feature
5. Deploy and assign members

---

## 6. Visual Conversion

### Chart Type Mapping

| Qlik Visual | Power BI Visual |
|-------------|-----------------|
| Bar Chart | Clustered Bar Chart |
| Line Chart | Line Chart |
| Combo Chart | Line and Clustered Column |
| Pivot Table | Matrix |
| Straight Table | Table |
| KPI Object | Card / KPI |
| Filter Pane | Slicer |
| Container | Bookmark Navigator |
| Scatter Plot | Scatter Chart |

---

## 7. Testing & Validation

### Pre-Migration Testing
- [ ] Source data verification
- [ ] Expression logic validation
- [ ] Security rule testing
- [ ] Performance benchmarking

### Post-Migration Testing
- [ ] Data accuracy comparison (< 0.01% variance)
- [ ] Visual layout verification
- [ ] Filter/slicer functionality
- [ ] Performance metrics (< 3s load time)
- [ ] Mobile responsiveness
- [ ] RLS enforcement

---

## 8. Go-Live Checklist

### Technical Readiness
- [ ] All data sources connected
- [ ] Refresh schedules configured
- [ ] Gateway setup complete
- [ ] Capacity sized appropriately

### User Readiness
- [ ] Training completed for all users
- [ ] Documentation published
- [ ] Support process established
- [ ] Feedback channel open

### Operational Readiness
- [ ] Monitoring dashboards active
- [ ] Incident response plan documented
- [ ] Rollback procedure tested
- [ ] Success metrics defined

---

## Appendix

### Glossary
- **QVD**: Qlik's optimized data file format
- **DAX**: Data Analysis Expressions (Power BI formula language)
- **RLS**: Row-Level Security
- **DirectQuery**: Real-time data connection mode

### Resources
- VizShift Migration Calculator
- DAX Expression Converter
- Compliance Checklist
- Performance Optimization Guide

---

*This guide is provided by VizShift Enterprise. For personalized migration assistance, contact your VizShift representative.*
`
    },
    "2": {
      filename: "dax-expression-cheat-sheet.md",
      mimeType: "text/markdown",
      content: `# DAX Expression Conversion Cheat Sheet

## VizShift Quick Reference Guide
Generated: ${date}

---

## Basic Aggregations

| Qlik | DAX | Notes |
|------|-----|-------|
| Sum(Field) | SUM('Table'[Field]) | Direct equivalent |
| Count(Field) | COUNT('Table'[Field]) | Counts non-blank |
| Count(DISTINCT Field) | DISTINCTCOUNT('Table'[Field]) | Unique count |
| Avg(Field) | AVERAGE('Table'[Field]) | Mean value |
| Min(Field) | MIN('Table'[Field]) | Minimum |
| Max(Field) | MAX('Table'[Field]) | Maximum |
| Median(Field) | MEDIAN('Table'[Field]) | Median value |

---

## Conditional Logic

| Qlik | DAX |
|------|-----|
| If(A, B, C) | IF(A, B, C) |
| Pick(Match(X, A, B, C), 1, 2, 3) | SWITCH(X, A, 1, B, 2, C, 3) |
| Alt(A, B, C) | COALESCE(A, B, C) |
| NullCount(Field) | COUNTBLANK('Table'[Field]) |

---

## String Functions

| Qlik | DAX |
|------|-----|
| Len(String) | LEN(String) |
| Left(String, N) | LEFT(String, N) |
| Right(String, N) | RIGHT(String, N) |
| Mid(String, Start, Len) | MID(String, Start, Len) |
| Upper(String) | UPPER(String) |
| Lower(String) | LOWER(String) |
| Trim(String) | TRIM(String) |
| Replace(String, Old, New) | SUBSTITUTE(String, Old, New) |
| SubField(String, Delimiter, N) | Custom using PATHITEM |

---

## Date Functions

| Qlik | DAX |
|------|-----|
| Today() | TODAY() |
| Now() | NOW() |
| Year(Date) | YEAR(Date) |
| Month(Date) | MONTH(Date) |
| Day(Date) | DAY(Date) |
| WeekDay(Date) | WEEKDAY(Date) |
| Date#(String, Format) | DATEVALUE(String) |
| AddMonths(Date, N) | EDATE(Date, N) |
| MonthStart(Date) | STARTOFMONTH(Date) |
| YearEnd(Date) | ENDOFYEAR(Date) |

---

## Set Analysis → CALCULATE

### Simple Filter
**Qlik:** \`Sum({<Year={2024}>} Sales)\`
**DAX:** \`CALCULATE(SUM(Sales[Amount]), 'Date'[Year] = 2024)\`

### Multiple Filters
**Qlik:** \`Sum({<Year={2024}, Region={'North','South'}>} Sales)\`
**DAX:** 
\`\`\`dax
CALCULATE(
    SUM(Sales[Amount]),
    'Date'[Year] = 2024,
    'Geography'[Region] IN {"North", "South"}
)
\`\`\`

### Exclude Filter
**Qlik:** \`Sum({<Year -= {2024}>} Sales)\`
**DAX:** \`CALCULATE(SUM(Sales[Amount]), 'Date'[Year] <> 2024)\`

### All Values (Ignore Selection)
**Qlik:** \`Sum({1} Sales)\`
**DAX:** \`CALCULATE(SUM(Sales[Amount]), ALL(Sales))\`

---

## Advanced Patterns

### Running Total
**Qlik:** \`RangeSum(Above(Sum(Sales), 0, RowNo()))\`
**DAX:**
\`\`\`dax
CALCULATE(
    SUM(Sales[Amount]),
    FILTER(
        ALL('Date'),
        'Date'[Date] <= MAX('Date'[Date])
    )
)
\`\`\`

### Previous Period
**Qlik:** \`Sum({<Year={$(=Year-1)}>} Sales)\`
**DAX:** \`CALCULATE(SUM(Sales[Amount]), SAMEPERIODLASTYEAR('Date'[Date]))\`

### Year-to-Date
**Qlik:** \`RangeSum(Above(Total Sum(Sales), 0, RowNo()))\`
**DAX:** \`TOTALYTD(SUM(Sales[Amount]), 'Date'[Date])\`

---

## Inter-Record Functions

| Qlik | DAX | Pattern |
|------|-----|---------|
| Peek(Field, N) | INDEX + OFFSET | Row reference |
| Previous(Field) | LAG pattern | Prior row |
| Above(Sum(F), N) | OFFSET function | Rows above |
| Below(Sum(F), N) | OFFSET function | Rows below |

---

## Aggr Function → SUMMARIZE

**Qlik:** \`Max(Aggr(Sum(Sales), Customer))\`
**DAX:**
\`\`\`dax
MAXX(
    SUMMARIZE('Sales', 'Sales'[Customer], "CustomerTotal", SUM('Sales'[Amount])),
    [CustomerTotal]
)
\`\`\`

---

*VizShift Enterprise - Your Migration Partner*
`
    },
    "3": {
      filename: "first-migration-project-transcript.txt",
      mimeType: "text/plain",
      content: `# Video Transcript: Setting Up Your First Migration Project

## VizShift Tutorial Series
Duration: 12:34
Generated: ${date}

---

[00:00] Welcome to VizShift! In this video, we'll walk through setting up your first migration project from start to finish.

[00:15] First, let's log into the VizShift platform. You'll see the main dashboard with your conversion queue, analytics, and quick actions.

[00:32] To start a new migration, click the "Upload" button in the sidebar or drag and drop your Qlik files directly onto the dashboard.

[00:48] VizShift supports three file types:
- QVD files (Qlik data extracts)
- QVW files (QlikView documents)
- QVF files (Qlik Sense applications)

[01:15] Let's upload a sample QVD file. I'll drag this "SalesData.qvd" onto the upload area.

[01:28] VizShift automatically analyzes the file and shows you:
- Record count: 150,000 rows
- Field count: 24 columns
- Data types detected
- Estimated conversion time: 2 minutes

[02:00] Now let's configure the conversion settings. You have several options:
1. Target format (PBIX for Power BI, or PBIT for templates)
2. Data refresh mode (Import or DirectQuery)
3. Optimization level (Standard or Enhanced)

[02:35] For most migrations, we recommend:
- PBIX format for complete, ready-to-use reports
- Import mode for best performance
- Enhanced optimization for enterprise data

[03:10] Click "Start Conversion" to begin. You'll see real-time progress in the queue.

[03:28] While the conversion runs, let's explore the analytics dashboard. This shows:
- Total files converted this month
- Success rate percentage
- Average conversion time
- Storage usage

[04:00] The conversion is complete! Let's review the results.

[04:15] Click on the completed job to see the conversion report. This includes:
- Data type mappings (Qlik → Power BI)
- Any warnings or recommendations
- Field-by-field breakdown

[04:45] VizShift automatically:
- Converted date formats
- Mapped numeric types
- Preserved relationships
- Generated the Power BI data model

[05:20] Now let's download the PBIX file. Click "Download" and save it to your computer.

[05:35] Open the file in Power BI Desktop. You'll see:
- All your data imported correctly
- Data model with proper relationships
- Ready for visual development

[06:00] Let's verify the data. Create a simple bar chart with Sales by Region.

[06:25] The numbers match exactly! VizShift ensures 100% data fidelity.

[06:45] Now let's set up a batch conversion for multiple files.

[07:00] Go to the Upload page and select multiple QVD files. VizShift can process up to 500 files in a single batch.

[07:30] For batch processing, you can:
- Set priority levels
- Assign to migration waves
- Add tags for organization
- Configure notifications

[08:00] Let's talk about best practices:

[08:10] Tip 1: Start with smaller files to validate your conversion settings before processing large datasets.

[08:30] Tip 2: Use the Expression Analyzer to identify complex Qlik expressions that may need manual review.

[08:55] Tip 3: Tag files by department or project for easier tracking in large migrations.

[09:20] Tip 4: Set up email notifications for completed conversions, especially for overnight batch jobs.

[09:45] Let's explore one more feature: the Migration Calculator.

[10:00] The Calculator helps you estimate:
- Total effort in hours
- Cost comparison (manual vs. automated)
- Timeline reduction
- ROI projection

[10:35] Enter your migration details:
- Number of applications: 150
- Average complexity: Medium
- Team size: 4 analysts

[10:55] VizShift calculates:
- Estimated hours saved: 2,400
- Cost savings: $180,000
- Timeline reduction: 6 months

[11:30] Finally, let's review your migration dashboard.

[11:45] The executive dashboard shows:
- Overall progress: 23% complete
- Applications converted: 35 of 150
- Data validated: 28 of 35
- User adoption: 85%

[12:00] That's everything you need to get started with VizShift!

[12:15] In our next video, we'll cover advanced expression conversion and DAX optimization.

[12:25] Thanks for watching! Subscribe for more migration tutorials.

[12:34] End of video.

---

*VizShift Enterprise - Accelerating Your BI Migration*
`
    },
    "4": {
      filename: "section-access-to-rls-playbook.md",
      mimeType: "text/markdown",
      content: `# Section Access to RLS Migration Playbook

## VizShift Security Migration Guide
Generated: ${date}

---

## Overview

This playbook provides detailed guidance on converting Qlik Section Access security to Power BI Row-Level Security (RLS). Security migration is critical for maintaining data governance and compliance during your BI transition.

---

## Understanding the Security Models

### Qlik Section Access
- Script-based security definition
- Reduction fields for data filtering
- USERID, GROUP, and NTNAME authentication
- Binary/text OMIT field support

### Power BI Row-Level Security
- DAX-based filter expressions
- Role-based access control
- Azure AD integration
- Dynamic and static rules

---

## Migration Approach

### Step 1: Export Section Access

Extract your current Section Access configuration:

\`\`\`qlik
// Original Section Access
Section Access;
LOAD * INLINE [
    ACCESS, USERID, PASSWORD, REGION
    ADMIN, Admin@company.com, *, *
    USER, John.Smith@company.com, , North
    USER, Jane.Doe@company.com, , South
    USER, Bob.Wilson@company.com, , "North;South"
];
Section Application;
\`\`\`

### Step 2: Map Users to Azure AD

Create a mapping table:

| Qlik USERID | Azure AD UPN | Regions | Role |
|-------------|--------------|---------|------|
| Admin@company.com | admin@company.onmicrosoft.com | All | Admin |
| John.Smith@company.com | john.smith@company.onmicrosoft.com | North | Regional User |
| Jane.Doe@company.com | jane.doe@company.onmicrosoft.com | South | Regional User |

### Step 3: Create RLS Roles in Power BI

**Admin Role (No Restrictions):**
\`\`\`dax
// Table: Geography
// Filter: TRUE()  (no filter - sees all data)
\`\`\`

**Regional User Role:**
\`\`\`dax
// Table: Geography
// Filter expression:
[Region] IN 
    SELECTCOLUMNS(
        FILTER(
            UserSecurity,
            UserSecurity[UserEmail] = USERPRINCIPALNAME()
        ),
        "Region", UserSecurity[Region]
    )
\`\`\`

### Step 4: Create Security Table

Import a security mapping table into your Power BI model:

| UserEmail | Region | Department |
|-----------|--------|------------|
| john.smith@company.onmicrosoft.com | North | Sales |
| jane.doe@company.onmicrosoft.com | South | Marketing |

### Step 5: Implement Dynamic RLS

\`\`\`dax
// Dynamic RLS using USERPRINCIPALNAME()
VAR CurrentUser = USERPRINCIPALNAME()
VAR UserRegions = 
    CALCULATETABLE(
        VALUES(UserSecurity[Region]),
        UserSecurity[UserEmail] = CurrentUser
    )
RETURN
    [Region] IN UserRegions
\`\`\`

---

## Complex Scenarios

### Multi-Value Reduction Fields

**Qlik (semicolon-separated):**
\`\`\`
USER, Bob@company.com, , "North;South;West"
\`\`\`

**Power BI:**
\`\`\`dax
// Create a bridge table with one row per user-region combination
// Then use standard RLS filter
[Region] IN VALUES(UserRegionBridge[Region])
\`\`\`

### Hierarchical Security

**Qlik:**
\`\`\`
USER, Manager@company.com, , "North*"  // Wildcard
\`\`\`

**Power BI:**
\`\`\`dax
// Use path functions for hierarchies
VAR UserLevel = LOOKUPVALUE(UserHierarchy[Level], UserHierarchy[Email], USERPRINCIPALNAME())
RETURN
    UserHierarchy[Level] >= UserLevel
\`\`\`

---

## Testing RLS

### In Power BI Desktop
1. Go to Modeling → View as Roles
2. Select the role to test
3. Optionally enter a specific user email
4. Verify data filtering

### In Power BI Service
1. Open the report
2. Click "..." → Security
3. Test as specific user
4. Validate access restrictions

---

## Validation Checklist

- [ ] All users mapped to Azure AD
- [ ] Security table imported correctly
- [ ] RLS roles created for each access level
- [ ] Dynamic filters working with USERPRINCIPALNAME()
- [ ] Admin bypass configured (if needed)
- [ ] Testing completed for all user types
- [ ] Documentation updated
- [ ] User communication sent

---

*VizShift Enterprise - Secure Migration Solutions*
`
    },
    "7": {
      filename: "compliance-checklist.md",
      mimeType: "text/markdown",
      content: `# Compliance Checklist for BI Migration

## VizShift Healthcare Compliance Template
Generated: ${date}

---

## Overview

This checklist ensures your BI migration meets enterprise compliance requirements for sensitive data handling. Use this document to validate compliance before, during, and after migration.

---

## Pre-Migration Compliance

### Data Classification
- [ ] Inventory all data sources containing sensitive data
- [ ] Classify data by sensitivity level (Confidential, Internal, Public)
- [ ] Document data flow diagrams
- [ ] Identify minimum necessary data requirements

### Access Controls
- [ ] Document current user access rights
- [ ] Map Qlik Section Access to Power BI RLS requirements
- [ ] Verify Azure AD integration for authentication
- [ ] Plan role-based access control structure

### Technical Safeguards
- [ ] Confirm encryption at rest (AES-256)
- [ ] Verify encryption in transit (TLS 1.2+)
- [ ] Document backup and recovery procedures
- [ ] Plan audit logging requirements

---

## During Migration

### Data Handling
- [ ] Use secure file transfer protocols
- [ ] Avoid storing sensitive data in temporary locations
- [ ] Encrypt all data in transit
- [ ] Limit access to migration tools

### Audit Trail
- [ ] Log all data access during migration
- [ ] Track file movements and transformations
- [ ] Document user actions with timestamps
- [ ] Retain logs for 7 years (enterprise policy)

### Quality Assurance
- [ ] Validate data integrity after conversion
- [ ] Verify no sensitive data exposed in error logs
- [ ] Test security controls before go-live
- [ ] Conduct penetration testing (if required)

---

## Post-Migration Compliance

### Access Verification
- [ ] Confirm RLS rules working correctly
- [ ] Test all user roles for appropriate access
- [ ] Verify admin oversight capabilities
- [ ] Document access approval workflow

### Monitoring Setup
- [ ] Configure audit log collection
- [ ] Set up anomaly detection alerts
- [ ] Establish regular access reviews
- [ ] Plan for incident response

### Documentation
- [ ] Update data processing agreements
- [ ] Revise privacy policies (if needed)
- [ ] Create user training materials
- [ ] Document security configurations

---

## Ongoing Compliance Requirements

### Monthly Tasks
- [ ] Review access logs for anomalies
- [ ] Verify backup integrity
- [ ] Check for unauthorized access attempts
- [ ] Update user access as needed

### Quarterly Tasks
- [ ] Conduct access review with managers
- [ ] Test disaster recovery procedures
- [ ] Review and update documentation
- [ ] Security awareness training refresh

### Annual Tasks
- [ ] Full compliance audit
- [ ] Risk assessment update
- [ ] Policy review and updates
- [ ] Third-party vendor assessment

---

## VizShift Compliance Features

### Built-in Compliance
- 7-year audit log retention
- Safe logging (no sensitive data in logs)
- Encrypted file processing
- Role-based access control

### Compliance Reports
- Access audit trail export
- User activity summaries
- Security configuration documentation
- Compliance certification records

---

## Contact Information

**Compliance Questions:**
- VizShift Security Team
- Compliance Officer (your organization)

**Incident Reporting:**
- Security Incident Hotline
- Privacy Breach Notification Team

---

*VizShift Enterprise - Enterprise Migration Platform*
`
    }
  };

  const defaultContent = {
    filename: `${resourceTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`,
    mimeType: "text/markdown",
    content: `# ${resourceTitle}

## VizShift Resource Document
Generated: ${date}

---

## Overview

This resource provides guidance on ${resourceTitle.toLowerCase()} for your Qlik to Power BI migration project.

---

## Key Points

1. **Planning** - Thorough planning ensures migration success
2. **Execution** - Follow proven migration patterns
3. **Validation** - Test thoroughly before go-live
4. **Support** - VizShift provides comprehensive assistance

---

## Getting Started

Visit the VizShift dashboard to begin your migration journey:
- Upload your Qlik files
- Configure conversion settings
- Monitor progress in real-time
- Download converted Power BI assets

---

## Additional Resources

- Migration Calculator
- Expression Converter
- Dependency Analyzer
- Security Migration Guide

---

*VizShift Enterprise - Your Migration Partner*
`
  };

  return resourceContents[resourceId] || defaultContent;
}

export function downloadResource(resourceId: string, resourceTitle: string, resourceType: string) {
  const { content, filename, mimeType } = generateResourceContent(resourceId, resourceTitle, resourceType);
  downloadTextFile(content, filename, mimeType);
}
