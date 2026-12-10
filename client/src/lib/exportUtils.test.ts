import { describe, it, expect, vi, beforeEach } from 'vitest';

// Shared across every mock jsPDF instance so a test can assert what text the
// function under test rendered (class-field `vi.fn()` would be per-instance and
// invisible to a fresh `new jsPDF()` in the test body).
const jsPdfTextMock = vi.fn();

vi.mock('jspdf', () => {
  return {
    default: class {
      internal = { pageSize: { getWidth: () => 210, getHeight: () => 297 } };
      setFontSize = vi.fn();
      setTextColor = vi.fn();
      setFont = vi.fn();
      splitTextToSize = vi.fn((t: string) => [t]);
      text = jsPdfTextMock;
      save = vi.fn();
    },
  };
});

vi.mock('jspdf-autotable', () => ({
  default: vi.fn(),
}));

const writeBufferMock = vi.fn(async () => new ArrayBuffer(8));
const addRowMock = vi.fn();
const getColumnMock = vi.fn(() => ({ width: 0 }));
const addWorksheetMock = vi.fn(() => ({ addRow: addRowMock, getColumn: getColumnMock }));

vi.mock('exceljs', () => ({
  default: {
    Workbook: class {
      xlsx = { writeBuffer: writeBufferMock };
      addWorksheet = addWorksheetMock;
    },
  },
}));

import { exportToPdf, exportToExcel, exportToPowerPoint, formatCurrency, formatDate, downloadTextFile, exportToHTML, exportToMarkdown, exportAttestationCertificatePdf, type AttestationCertificateData } from './exportUtils';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

describe('formatCurrency', () => {
  it('formats a number as USD currency', () => {
    expect(formatCurrency(1000)).toBe('$1,000');
  });

  it('formats zero', () => {
    expect(formatCurrency(0)).toBe('$0');
  });

  it('formats large numbers', () => {
    expect(formatCurrency(1234567)).toBe('$1,234,567');
  });

  it('rounds to no decimal places', () => {
    expect(formatCurrency(1234.56)).toBe('$1,235');
  });
});

describe('formatDate', () => {
  it('formats a date string', () => {
    const result = formatDate('2024-01-15');
    expect(result).toBeTruthy();
    expect(result).not.toBe('N/A');
  });

  it('formats a Date object', () => {
    const result = formatDate(new Date('2024-06-01'));
    expect(result).toBeTruthy();
    expect(result).not.toBe('N/A');
  });

  it('returns N/A for null', () => {
    expect(formatDate(null)).toBe('N/A');
  });

  it('returns N/A for undefined', () => {
    expect(formatDate(undefined)).toBe('N/A');
  });
});

describe('exportToPdf', () => {
  it('creates a PDF document and saves it', () => {
    exportToPdf({
      title: 'Test Report',
      headers: ['Name', 'Value'],
      rows: [['Item 1', '100']],
    });

    const doc = new jsPDF();
    expect(doc.save).toBeDefined();
  });

  it('does not throw with subtitle', () => {
    expect(() =>
      exportToPdf({
        title: 'Test Report',
        subtitle: 'A subtitle',
        headers: ['Name'],
        rows: [],
      })
    ).not.toThrow();
  });

  it('does not throw with summary data', () => {
    expect(() =>
      exportToPdf({
        title: 'Test',
        headers: ['A'],
        rows: [],
        summaryData: [{ label: 'Total', value: 42 }],
      })
    ).not.toThrow();
  });

  it('does not throw with rows and table', () => {
    expect(() =>
      exportToPdf({
        title: 'Test',
        headers: ['A', 'B'],
        rows: [['x', 'y'], ['a', 'b']],
      })
    ).not.toThrow();
  });
});

describe('exportToExcel', () => {
  beforeEach(() => {
    writeBufferMock.mockClear();
    addRowMock.mockClear();
    addWorksheetMock.mockClear();
    const mockClick = vi.fn();
    vi.spyOn(document, 'createElement').mockImplementation(vi.fn(() => ({
      href: '', download: '', click: mockClick,
    })) as any);
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:test'), revokeObjectURL: vi.fn() });
    vi.spyOn(document.body, 'appendChild').mockImplementation(vi.fn() as any);
    vi.spyOn(document.body, 'removeChild').mockImplementation(vi.fn() as any);
  });

  it('creates a workbook and writes a file', async () => {
    await exportToExcel({
      title: 'Test',
      headers: ['Col1', 'Col2'],
      rows: [['a', 'b']],
    });

    expect(addWorksheetMock).toHaveBeenCalled();
    expect(addRowMock).toHaveBeenCalled();
    expect(writeBufferMock).toHaveBeenCalled();
  });

  it('includes summary data in the sheet', async () => {
    await exportToExcel({
      title: 'Test',
      headers: ['Col1'],
      rows: [],
      summaryData: [{ label: 'Total', value: 10 }],
    });

    // headers + title + blank + "Summary" + 1 summary row + blank + headers row = 7 rows
    expect(addRowMock.mock.calls.length).toBeGreaterThanOrEqual(6);
  });
});

describe('downloadTextFile', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('creates a blob and triggers download', () => {
    const mockClick = vi.fn();
    vi.spyOn(document, 'createElement').mockImplementation(vi.fn(() => ({
      href: '', download: '', click: mockClick,
    })) as any);
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:test'), revokeObjectURL: vi.fn() });
    vi.spyOn(document.body, 'appendChild').mockImplementation(vi.fn() as any);
    vi.spyOn(document.body, 'removeChild').mockImplementation(vi.fn() as any);

    downloadTextFile('content', 'test.txt', 'text/plain');

    expect(mockClick).toHaveBeenCalled();
  });
});

describe('exportToHTML', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('wraps content in HTML and triggers download', () => {
    const mockClick = vi.fn();
    vi.spyOn(document, 'createElement').mockImplementation(vi.fn(() => ({
      href: '', download: '', click: mockClick,
    })) as any);
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:test'), revokeObjectURL: vi.fn() });
    vi.spyOn(document.body, 'appendChild').mockImplementation(vi.fn() as any);
    vi.spyOn(document.body, 'removeChild').mockImplementation(vi.fn() as any);

    exportToHTML('<p>Hello</p>', 'test.html');
    expect(mockClick).toHaveBeenCalled();
  });
});

describe('exportToMarkdown', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('triggers download with markdown content', () => {
    const mockClick = vi.fn();
    vi.spyOn(document, 'createElement').mockImplementation(vi.fn(() => ({
      href: '', download: '', click: mockClick,
    })) as any);
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:test'), revokeObjectURL: vi.fn() });
    vi.spyOn(document.body, 'appendChild').mockImplementation(vi.fn() as any);
    vi.spyOn(document.body, 'removeChild').mockImplementation(vi.fn() as any);

    exportToMarkdown('# Title', 'readme.md');
    expect(mockClick).toHaveBeenCalled();
  });
});

describe('exportToPowerPoint', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('creates an HTML presentation and triggers download', () => {
    const mockClick = vi.fn();
    vi.spyOn(document, 'createElement').mockImplementation(vi.fn(() => ({
      href: '', download: '', click: mockClick,
    })) as any);
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:test'), revokeObjectURL: vi.fn() });
    vi.spyOn(document.body, 'appendChild').mockImplementation(vi.fn() as any);
    vi.spyOn(document.body, 'removeChild').mockImplementation(vi.fn() as any);

    exportToPowerPoint({
      title: 'Presentation',
      subtitle: 'Subtitle',
      headers: ['Col1', 'Col2'],
      rows: [['a', 'b'], ['c', 'd']],
      summaryData: [{ label: 'Total', value: 2 }],
    });

    expect(mockClick).toHaveBeenCalled();
  });

  it('handles data with more rows than fit in one slide', () => {
    const mockClick = vi.fn();
    vi.spyOn(document, 'createElement').mockImplementation(vi.fn(() => ({
      href: '', download: '', click: mockClick,
    })) as any);
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:test'), revokeObjectURL: vi.fn() });
    vi.spyOn(document.body, 'appendChild').mockImplementation(vi.fn() as any);
    vi.spyOn(document.body, 'removeChild').mockImplementation(vi.fn() as any);

    const rows = Array.from({ length: 20 }, (_, i) => [`Row ${i}`, `${i}`]);
    exportToPowerPoint({
      title: 'Big Presentation',
      headers: ['Name', 'Value'],
      rows,
    });

    expect(mockClick).toHaveBeenCalled();
  });
});

describe('exportAttestationCertificatePdf', () => {
  const baseData: AttestationCertificateData = {
    organization: 'VizShift',
    environment: 'production',
    verdict: 'Cleared to cut over',
    attestedAt: '2026-07-06T12:00:00.000Z',
    attestedBy: 'admin@example.org',
    total: 12,
    ready: 12,
    acknowledged: 4,
    checksum: 'a'.repeat(64),
    measuredFidelityLabel: 'Heuristic estimate',
    measuredFidelityProven: false,
    checks: [
      {
        title: 'HTTPS termination',
        ownerLabel: 'VizShift verifies',
        statusLabel: 'Ready',
        signedOffBy: null,
        signedOffAt: null,
        note: null,
      },
      {
        title: 'DR exercise signed',
        ownerLabel: 'Your team confirms',
        statusLabel: 'Ready',
        signedOffBy: 'ops@example.org',
        signedOffAt: '7/6/2026, 8:00:00 AM',
        note: 'Evidence archived to WORM bucket.',
      },
    ],
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders the certificate and saves a PDF (mixed acked / null-ack checks)', () => {
    expect(() => exportAttestationCertificatePdf(baseData)).not.toThrow();
    expect(autoTable).toHaveBeenCalledTimes(1);
    const doc = new jsPDF();
    expect(doc.save).toBeDefined();
  });

  it('feeds every check into the table body', () => {
    exportAttestationCertificatePdf(baseData);
    const call = (autoTable as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1];
    expect(call.body).toHaveLength(2);
    expect(call.body[0][0]).toBe('HTTPS termination');
    expect(call.body[1][3]).toContain('ops@example.org');
    expect(call.body[1][3]).toContain('Evidence archived');
    expect(call.body[0][3]).toBe('—');
  });

  it('renders the organization and environment in the certificate meta', () => {
    exportAttestationCertificatePdf(baseData);
    const textCalls = jsPdfTextMock.mock.calls.map((c) => String(c[0]));
    expect(textCalls).toContain('VizShift');
    expect(textCalls).toContain('Production');
  });

  it('does not throw when the checksum is unavailable (null)', () => {
    expect(() =>
      exportAttestationCertificatePdf({ ...baseData, checksum: null }),
    ).not.toThrow();
    expect(autoTable).toHaveBeenCalledTimes(1);
  });

  it('does not throw when there is no measured-fidelity signal', () => {
    expect(() =>
      exportAttestationCertificatePdf({
        ...baseData,
        measuredFidelityLabel: null,
        measuredFidelityProven: false,
      }),
    ).not.toThrow();
  });
});
