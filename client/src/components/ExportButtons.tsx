import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Download, FileText, FileSpreadsheet, Presentation } from "lucide-react";
import { exportToPdf, exportToExcel, exportToPowerPoint } from "@/lib/exportUtils";

interface ExportButtonsProps {
  title: string;
  subtitle?: string;
  headers: string[];
  rows: (string | number)[][];
  summaryData?: { label: string; value: string | number }[];
  jobId?: string;
}

export function ExportButtons({ title, subtitle, headers, rows, summaryData }: ExportButtonsProps) {
  const handlePdfExport = () => {
    exportToPdf({ title, subtitle, headers, rows, summaryData });
  };

  const handleExcelExport = () => {
    exportToExcel({ title, headers, rows, summaryData });
  };

  const handlePowerPointExport = () => {
    exportToPowerPoint({ title, subtitle, headers, rows, summaryData });
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" data-testid="button-export">
          <Download className="mr-2 h-4 w-4" />
          Export
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={handlePdfExport} data-testid="menu-export-pdf">
          <FileText className="mr-2 h-4 w-4" />
          Export as PDF
        </DropdownMenuItem>
        <DropdownMenuItem onClick={handleExcelExport} data-testid="menu-export-excel">
          <FileSpreadsheet className="mr-2 h-4 w-4" />
          Export as Excel
        </DropdownMenuItem>
        <DropdownMenuItem onClick={handlePowerPointExport} data-testid="menu-export-pptx">
          <Presentation className="mr-2 h-4 w-4" />
          Export as Slides (HTML)
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}