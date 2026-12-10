import { useState, useCallback } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { QvdSchemaExtractResult, QvdSchemaResult as ApiQvdSchema } from "@shared/analytics";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import {
  FileText,
  Upload,
  Copy,
  Download,
  Play,
  AlertTriangle,
  CheckCircle2,
  Info,
  Database,
  RefreshCw,
  Trash2,
  FileJson,
  FileSpreadsheet,
  FileCode,
  ArrowRight,
  Clock,
  User,
  Hash,
  Type,
  Tag,
  Layers
} from "lucide-react";
import { csvField } from "@shared/csv";

interface QvdField {
  name: string;
  type: string;
  byteWidth: number;
  fixPointDecimals: number;
  tags: string[];
  format?: string;
  powerBiType: string;
  powerBiNotes: string;
}

interface QvdSchema {
  tableName: string;
  rowCount: number;
  createdAt: string;
  creator: string;
  sourceFile: string;
  fields: QvdField[];
  warnings: string[];
}

const qvdTypeToPowerBi: Record<string, { type: string; notes: string }> = {
  "UNKNOWN": { type: "Text", notes: "Default fallback - verify data type" },
  "ASCII": { type: "Text", notes: "Direct mapping to Text" },
  "TEXT": { type: "Text", notes: "Direct mapping to Text" },
  "FIX": { type: "Decimal Number", notes: "Fixed point - use with precision" },
  "REAL": { type: "Decimal Number", notes: "Floating point number" },
  "INTEGER": { type: "Whole Number", notes: "Direct mapping to Int64" },
  "TIMESTAMP": { type: "DateTime", notes: "Use DateTime or Date/Time" },
  "DATE": { type: "Date", notes: "Date only, no time component" },
  "TIME": { type: "Time", notes: "Time only, no date component" },
  "INTERVAL": { type: "Duration", notes: "Time interval mapping" },
  "MONEY": { type: "Currency", notes: "Use Currency or Fixed Decimal" },
  "DUAL": { type: "Text", notes: "Dual values - may need special handling" }
};

const tagDescriptions: Record<string, string> = {
  "$ascii": "ASCII text field",
  "$text": "Text/String field",
  "$integer": "Integer numeric field",
  "$numeric": "Numeric field (includes decimals)",
  "$hidden": "Hidden field - not visible in UI",
  "$key": "Key field for associations",
  "$date": "Date formatted field",
  "$timestamp": "Timestamp formatted field",
  "$time": "Time formatted field"
};

const sampleQvdHeaders = [
  {
    name: "Sales Data QVD",
    xml: `<?xml version="1.0" encoding="utf-8"?>
<QvdTableHeader>
  <QvBuildNo>12.20.0</QvBuildNo>
  <CreatorDoc>SalesApp.qvf</CreatorDoc>
  <CreateUtcTime>2024-01-15 08:30:00</CreateUtcTime>
  <TableName>FactSales</TableName>
  <NoOfRecords>125000</NoOfRecords>
  <Fields>
    <QvdFieldHeader>
      <FieldName>OrderID</FieldName>
      <Type>INTEGER</Type>
      <ByteWidth>4</ByteWidth>
      <FixPointDecimals>0</FixPointDecimals>
      <Tags><String>$integer</String><String>$key</String></Tags>
    </QvdFieldHeader>
    <QvdFieldHeader>
      <FieldName>CustomerName</FieldName>
      <Type>ASCII</Type>
      <ByteWidth>256</ByteWidth>
      <FixPointDecimals>0</FixPointDecimals>
      <Tags><String>$ascii</String><String>$text</String></Tags>
    </QvdFieldHeader>
    <QvdFieldHeader>
      <FieldName>OrderDate</FieldName>
      <Type>REAL</Type>
      <ByteWidth>8</ByteWidth>
      <FixPointDecimals>0</FixPointDecimals>
      <Tags><String>$numeric</String><String>$date</String></Tags>
    </QvdFieldHeader>
    <QvdFieldHeader>
      <FieldName>Amount</FieldName>
      <Type>FIX</Type>
      <ByteWidth>8</ByteWidth>
      <FixPointDecimals>2</FixPointDecimals>
      <Tags><String>$numeric</String></Tags>
    </QvdFieldHeader>
    <QvdFieldHeader>
      <FieldName>Quantity</FieldName>
      <Type>INTEGER</Type>
      <ByteWidth>4</ByteWidth>
      <FixPointDecimals>0</FixPointDecimals>
      <Tags><String>$integer</String></Tags>
    </QvdFieldHeader>
  </Fields>
</QvdTableHeader>`
  },
  {
    name: "Product Master QVD",
    xml: `<?xml version="1.0" encoding="utf-8"?>
<QvdTableHeader>
  <QvBuildNo>12.20.0</QvBuildNo>
  <CreatorDoc>ProductsApp.qvf</CreatorDoc>
  <CreateUtcTime>2024-01-10 14:22:00</CreateUtcTime>
  <TableName>DimProduct</TableName>
  <NoOfRecords>5420</NoOfRecords>
  <Fields>
    <QvdFieldHeader>
      <FieldName>ProductID</FieldName>
      <Type>INTEGER</Type>
      <ByteWidth>4</ByteWidth>
      <FixPointDecimals>0</FixPointDecimals>
      <Tags><String>$integer</String><String>$key</String></Tags>
    </QvdFieldHeader>
    <QvdFieldHeader>
      <FieldName>ProductName</FieldName>
      <Type>ASCII</Type>
      <ByteWidth>512</ByteWidth>
      <FixPointDecimals>0</FixPointDecimals>
      <Tags><String>$ascii</String><String>$text</String></Tags>
    </QvdFieldHeader>
    <QvdFieldHeader>
      <FieldName>Category</FieldName>
      <Type>ASCII</Type>
      <ByteWidth>128</ByteWidth>
      <FixPointDecimals>0</FixPointDecimals>
      <Tags><String>$ascii</String><String>$text</String></Tags>
    </QvdFieldHeader>
    <QvdFieldHeader>
      <FieldName>UnitPrice</FieldName>
      <Type>FIX</Type>
      <ByteWidth>8</ByteWidth>
      <FixPointDecimals>2</FixPointDecimals>
      <Tags><String>$numeric</String></Tags>
    </QvdFieldHeader>
    <QvdFieldHeader>
      <FieldName>IsActive</FieldName>
      <Type>INTEGER</Type>
      <ByteWidth>1</ByteWidth>
      <FixPointDecimals>0</FixPointDecimals>
      <Tags><String>$integer</String><String>$hidden</String></Tags>
    </QvdFieldHeader>
  </Fields>
</QvdTableHeader>`
  }
];

function parseQvdXml(xmlContent: string): QvdSchema {
  const warnings: string[] = [];
  
  const getTagValue = (xml: string, tag: string): string => {
    const regex = new RegExp(`<${tag}>([^<]*)</${tag}>`, "i");
    const match = xml.match(regex);
    return match ? match[1].trim() : "";
  };

  const tableName = getTagValue(xmlContent, "TableName") || "Unknown";
  const rowCount = parseInt(getTagValue(xmlContent, "NoOfRecords") || "0", 10);
  const createdAt = getTagValue(xmlContent, "CreateUtcTime") || "Unknown";
  const creator = getTagValue(xmlContent, "CreatorDoc") || "Unknown";
  const sourceFile = getTagValue(xmlContent, "SourceFile") || tableName + ".qvd";

  const fieldsMatch = xmlContent.match(/<Fields>([\s\S]*?)<\/Fields>/i);
  const fieldsXml = fieldsMatch ? fieldsMatch[1] : "";
  
  const fieldHeaders = fieldsXml.match(/<QvdFieldHeader>([\s\S]*?)<\/QvdFieldHeader>/gi) || [];
  
  const fields: QvdField[] = fieldHeaders.map((fieldXml) => {
    const name = getTagValue(fieldXml, "FieldName") || "Unknown";
    const type = getTagValue(fieldXml, "Type") || "UNKNOWN";
    const byteWidth = parseInt(getTagValue(fieldXml, "ByteWidth") || "0", 10);
    const fixPointDecimals = parseInt(getTagValue(fieldXml, "FixPointDecimals") || "0", 10);
    const format = getTagValue(fieldXml, "Format");
    
    const tagsMatch = fieldXml.match(/<Tags>([\s\S]*?)<\/Tags>/i);
    const tagsXml = tagsMatch ? tagsMatch[1] : "";
    const tagMatches = tagsXml.match(/<String>([^<]*)<\/String>/gi) || [];
    const tags = tagMatches.map(t => t.replace(/<\/?String>/gi, ""));
    
    const typeKey = type.toUpperCase();
    const pbiMapping = qvdTypeToPowerBi[typeKey] || qvdTypeToPowerBi["UNKNOWN"];
    
    let powerBiType = pbiMapping.type;
    let powerBiNotes = pbiMapping.notes;
    
    if (tags.includes("$date")) {
      powerBiType = "Date";
      powerBiNotes = "Date field detected from tags";
    } else if (tags.includes("$timestamp")) {
      powerBiType = "DateTime";
      powerBiNotes = "Timestamp field detected from tags";
    } else if (tags.includes("$time")) {
      powerBiType = "Time";
      powerBiNotes = "Time field detected from tags";
    }
    
    return {
      name,
      type,
      byteWidth,
      fixPointDecimals,
      tags,
      format,
      powerBiType,
      powerBiNotes
    };
  });

  if (fields.length === 0) {
    warnings.push("No fields detected - verify XML format is correct");
  }
  if (!tableName || tableName === "Unknown") {
    warnings.push("Table name not found in QVD header");
  }
  if (rowCount === 0) {
    warnings.push("Row count is zero or not detected");
  }

  return {
    tableName,
    rowCount,
    createdAt,
    creator,
    sourceFile,
    fields,
    warnings
  };
}

function generatePowerQueryM(schema: QvdSchema): string {
  const fieldTypes = schema.fields.map(f => {
    let mType = "type text";
    switch (f.powerBiType) {
      case "Whole Number": mType = "Int64.Type"; break;
      case "Decimal Number": mType = "type number"; break;
      case "Currency": mType = "Currency.Type"; break;
      case "Date": mType = "type date"; break;
      case "DateTime": mType = "type datetime"; break;
      case "Time": mType = "type time"; break;
      case "Duration": mType = "type duration"; break;
      default: mType = "type text";
    }
    return `{"${f.name}", ${mType}}`;
  }).join(",\n        ");

  return `let
    // QVD Schema: ${schema.tableName}
    // Source: ${schema.sourceFile}
    // Records: ${schema.rowCount.toLocaleString()}
    // Created: ${schema.createdAt}
    
    Source = Qvd.Tables("\\\\server\\qvd\\${schema.sourceFile}"),
    
    // Apply data type transformations
    TypedTable = Table.TransformColumnTypes(Source, {
        ${fieldTypes}
    })
in
    TypedTable`;
}

function generateSchemaJson(schemas: QvdSchema[]): string {
  return JSON.stringify(schemas.map(s => ({
    tableName: s.tableName,
    rowCount: s.rowCount,
    createdAt: s.createdAt,
    creator: s.creator,
    sourceFile: s.sourceFile,
    fieldCount: s.fields.length,
    fields: s.fields.map(f => ({
      name: f.name,
      qvdType: f.type,
      powerBiType: f.powerBiType,
      byteWidth: f.byteWidth,
      fixPointDecimals: f.fixPointDecimals,
      tags: f.tags
    }))
  })), null, 2);
}

function generateSchemaCsv(schemas: QvdSchema[]): string {
  const headers = "Table,Field,QVD Type,Power BI Type,Byte Width,Decimals,Tags,Notes";
  const rows = schemas.flatMap(s =>
    s.fields.map(f =>
      [s.tableName, f.name, f.type, f.powerBiType, f.byteWidth, f.fixPointDecimals, f.tags.join("; "), f.powerBiNotes].map(csvField).join(",")
    )
  );
  return [headers, ...rows].join("\n");
}

function generateSchemaMarkdown(schemas: QvdSchema[]): string {
  return schemas.map(s => `# ${s.tableName}

## Overview
- **Source File:** ${s.sourceFile}
- **Row Count:** ${s.rowCount.toLocaleString()}
- **Created:** ${s.createdAt}
- **Creator:** ${s.creator}
- **Fields:** ${s.fields.length}

## Schema

| Field | QVD Type | Power BI Type | Byte Width | Decimals | Tags |
|-------|----------|---------------|------------|----------|------|
${s.fields.map(f => `| ${f.name} | ${f.type} | ${f.powerBiType} | ${f.byteWidth} | ${f.fixPointDecimals} | ${f.tags.join(", ")} |`).join("\n")}

## Power Query M Code

\`\`\`powerquery
${generatePowerQueryM(s)}
\`\`\`

---
`).join("\n");
}

export default function QvdSchemaExtractor() {
  const { toast } = useToast();
  const [xmlInput, setXmlInput] = useState("");
  const [schemas, setSchemas] = useState<QvdSchema[]>([]);
  const [isParsing, setIsParsing] = useState(false);
  const [activeTab, setActiveTab] = useState("schema");
  const [selectedSchema, setSelectedSchema] = useState<number>(0);
  const [isDragging, setIsDragging] = useState(false);

  const parseMutation = useMutation({
    mutationFn: async (xml: string) => {
      const res = await apiRequest("POST", "/api/analytics/qvd-schema-extract", { xml });
      return (await res.json()) as QvdSchemaExtractResult;
    },
    onSuccess: (data) => {
      const mapped: QvdSchema[] = data.schemas.map((s: ApiQvdSchema) => ({
        tableName: s.tableName,
        rowCount: s.rowCount,
        createdAt: s.createdAt,
        creator: s.creator,
        sourceFile: s.sourceFile,
        fields: s.fields.map((f) => ({
          name: f.name,
          type: f.type,
          byteWidth: f.byteWidth,
          fixPointDecimals: f.fixPointDecimals,
          tags: f.tags,
          format: f.format,
          powerBiType: f.powerBiType,
          powerBiNotes: f.powerBiNotes,
        })),
        warnings: s.warnings,
      }));
      setSchemas((prev) => {
        setSelectedSchema(prev.length);
        return [...prev, ...mapped];
      });
      setXmlInput("");
      toast({
        title: "Schema extracted",
        description: `Successfully parsed ${mapped.length} QVD schema(s)`,
      });
    },
    onError: (err) => {
      toast({
        title: "Parse error",
        description: err instanceof Error ? err.message : "Failed to parse QVD XML header",
        variant: "destructive",
      });
    },
  });

  const handleParse = useCallback(() => {
    if (!xmlInput.trim()) {
      toast({
        title: "No input provided",
        description: "Please paste QVD XML header or upload a file",
        variant: "destructive",
      });
      return;
    }
    parseMutation.mutate(xmlInput);
  }, [xmlInput, toast, parseMutation]);

  const isParsingActive = parseMutation.isPending || isParsing;
  void isParsingActive;

  const loadSample = (sample: typeof sampleQvdHeaders[0]) => {
    setXmlInput(sample.xml);
    toast({
      title: "Sample loaded",
      description: sample.name
    });
  };

  const clearSchemas = () => {
    setSchemas([]);
    setSelectedSchema(0);
    toast({
      title: "Cleared",
      description: "All schemas removed"
    });
  };

  const copyToClipboard = (text: string, label: string) => {
    navigator.clipboard.writeText(text);
    toast({
      title: "Copied to clipboard",
      description: `${label} copied successfully`
    });
  };

  const downloadFile = (content: string, filename: string, type: string) => {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    
    const files = Array.from(e.dataTransfer.files);
    if (files.length === 0) return;
    
    files.forEach(file => {
      const reader = new FileReader();
      reader.onload = (event) => {
        const content = event.target?.result as string;
        if (content.includes("<QvdTableHeader>") || content.includes("<?xml")) {
          setXmlInput(prev => prev + (prev ? "\n" : "") + content);
        } else {
          toast({
            title: "Invalid file",
            description: `${file.name} doesn't appear to contain QVD XML header`,
            variant: "destructive"
          });
        }
      };
      reader.readAsText(file);
    });
  };

  const currentSchema = schemas[selectedSchema];

  return (
    <div className="container mx-auto p-6 max-w-7xl">
      <div className="mb-8">
        <div className="flex items-center gap-3 mb-2">
          <Database className="h-8 w-8 text-violet-500" />
          <h1 className="text-3xl font-bold" data-testid="text-page-title">QVD Schema Extractor</h1>
          <Badge className="bg-violet-500/10 text-violet-500 border-violet-500/20">Enterprise Tool</Badge>
        </div>
        <p className="text-muted-foreground text-lg">
          Extract schema metadata from QVD file headers for Power BI migration planning
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-6">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FileText className="h-5 w-5 text-violet-500" />
              QVD Header Input
            </CardTitle>
            <CardDescription>
              Paste QVD XML header or upload QVD header files
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div
              className={`relative mb-4 border-2 border-dashed rounded-lg p-4 transition-colors ${
                isDragging 
                  ? "border-violet-500 bg-violet-500/10" 
                  : "border-muted-foreground/25 hover:border-muted-foreground/50"
              }`}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              data-testid="dropzone-qvd-upload"
            >
              <div className="flex flex-col items-center justify-center py-4 text-center">
                <Upload className="h-8 w-8 text-muted-foreground mb-2" />
                <p className="text-sm text-muted-foreground">
                  Drag & drop QVD header files here, or paste XML below
                </p>
                <p className="text-xs text-muted-foreground mt-1">
                  Supports batch upload of multiple files
                </p>
              </div>
            </div>

            <Textarea
              className="font-mono text-sm h-48 resize-none mb-4"
              value={xmlInput}
              onChange={(e) => setXmlInput(e.target.value)}
              placeholder="Paste QVD XML header content here...&#10;&#10;<?xml version=&quot;1.0&quot; encoding=&quot;utf-8&quot;?>&#10;<QvdTableHeader>&#10;  ..."
              data-testid="input-qvd-xml"
            />

            <div className="flex gap-2 flex-wrap">
              <Button
                onClick={handleParse}
                disabled={isParsing || !xmlInput.trim()}
                className="bg-violet-500 hover:bg-violet-600"
                data-testid="button-parse-schema"
              >
                {isParsing ? (
                  <>
                    <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                    Parsing...
                  </>
                ) : (
                  <>
                    <Play className="h-4 w-4 mr-2" />
                    Extract Schema
                  </>
                )}
              </Button>
              {schemas.length > 0 && (
                <Button
                  variant="outline"
                  onClick={clearSchemas}
                  data-testid="button-clear-all"
                >
                  <Trash2 className="h-4 w-4 mr-2" />
                  Clear All
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Layers className="h-5 w-5 text-violet-500" />
              Sample Headers
            </CardTitle>
            <CardDescription>
              Load example QVD headers to explore
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {sampleQvdHeaders.map((sample, idx) => (
                <Button
                  key={idx}
                  variant="outline"
                  className="w-full justify-start"
                  onClick={() => loadSample(sample)}
                  data-testid={`button-sample-${idx + 1}`}
                >
                  <FileText className="h-4 w-4 mr-2 text-violet-500" />
                  {sample.name}
                </Button>
              ))}
            </div>

            <div className="mt-4 p-3 bg-violet-500/10 rounded-lg">
              <div className="flex items-start gap-2">
                <Info className="h-4 w-4 text-violet-500 mt-0.5" />
                <div className="text-sm">
                  <p className="font-medium text-violet-500">QVD Header Location</p>
                  <p className="text-muted-foreground text-xs mt-1">
                    QVD files contain XML headers at the start of the file. You can extract headers using Qlik tools or read the first few KB of any .qvd file.
                  </p>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {schemas.length > 0 && (
        <>
          {schemas.length > 1 && (
            <Card className="mb-6">
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2">
                  <Database className="h-5 w-5 text-violet-500" />
                  Analyzed Schemas ({schemas.length})
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex gap-2 flex-wrap">
                  {schemas.map((schema, idx) => (
                    <Button
                      key={idx}
                      variant={selectedSchema === idx ? "default" : "outline"}
                      size="sm"
                      onClick={() => setSelectedSchema(idx)}
                      className={selectedSchema === idx ? "bg-violet-500 hover:bg-violet-600" : ""}
                      data-testid={`button-schema-${idx + 1}`}
                    >
                      {schema.tableName}
                      <Badge variant="secondary" className="ml-2 text-xs">
                        {schema.fields.length} fields
                      </Badge>
                    </Button>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {currentSchema && (
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between flex-wrap gap-4">
                  <div>
                    <CardTitle className="flex items-center gap-2">
                      <Database className="h-5 w-5 text-violet-500" />
                      {currentSchema.tableName}
                    </CardTitle>
                    <CardDescription className="flex flex-wrap gap-4 mt-2">
                      <span className="flex items-center gap-1">
                        <Hash className="h-3 w-3" />
                        {currentSchema.rowCount.toLocaleString()} rows
                      </span>
                      <span className="flex items-center gap-1">
                        <Type className="h-3 w-3" />
                        {currentSchema.fields.length} fields
                      </span>
                      <span className="flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {currentSchema.createdAt}
                      </span>
                      <span className="flex items-center gap-1">
                        <User className="h-3 w-3" />
                        {currentSchema.creator}
                      </span>
                    </CardDescription>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => downloadFile(generateSchemaJson(schemas), "qvd_schemas.json", "application/json")}
                      data-testid="button-export-json"
                    >
                      <FileJson className="h-4 w-4 mr-1" />
                      JSON
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => downloadFile(generateSchemaCsv(schemas), "qvd_schemas.csv", "text/csv")}
                      data-testid="button-export-csv"
                    >
                      <FileSpreadsheet className="h-4 w-4 mr-1" />
                      CSV
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => downloadFile(generateSchemaMarkdown(schemas), "qvd_schemas.md", "text/markdown")}
                      data-testid="button-export-markdown"
                    >
                      <FileCode className="h-4 w-4 mr-1" />
                      Markdown
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                {currentSchema.warnings.length > 0 && (
                  <div className="mb-4 p-3 bg-yellow-500/10 border border-yellow-500/20 rounded-lg">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="h-4 w-4 text-yellow-500 mt-0.5" />
                      <div>
                        <p className="font-medium text-yellow-600 dark:text-yellow-400 text-sm">Warnings</p>
                        <ul className="text-sm text-muted-foreground mt-1 list-disc list-inside">
                          {currentSchema.warnings.map((w, i) => (
                            <li key={i}>{w}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>
                )}

                <Tabs value={activeTab} onValueChange={setActiveTab}>
                  <TabsList className="mb-4">
                    <TabsTrigger value="schema" data-testid="tab-schema">
                      <Type className="h-4 w-4 mr-1" />
                      Schema
                    </TabsTrigger>
                    <TabsTrigger value="mapping" data-testid="tab-mapping">
                      <ArrowRight className="h-4 w-4 mr-1" />
                      Type Mapping
                    </TabsTrigger>
                    <TabsTrigger value="powerquery" data-testid="tab-powerquery">
                      <FileCode className="h-4 w-4 mr-1" />
                      Power Query M
                    </TabsTrigger>
                    <TabsTrigger value="tags" data-testid="tab-tags">
                      <Tag className="h-4 w-4 mr-1" />
                      Tags Reference
                    </TabsTrigger>
                  </TabsList>

                  <TabsContent value="schema">
                    <ScrollArea className="h-96">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Field Name</TableHead>
                            <TableHead>QVD Type</TableHead>
                            <TableHead>Byte Width</TableHead>
                            <TableHead>Decimals</TableHead>
                            <TableHead>Tags</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {currentSchema.fields.map((field, idx) => (
                            <TableRow key={idx} data-testid={`row-field-${idx + 1}`}>
                              <TableCell className="font-mono font-medium">{field.name}</TableCell>
                              <TableCell>
                                <Badge variant="outline" className="bg-violet-500/10 text-violet-500 border-violet-500/20">
                                  {field.type}
                                </Badge>
                              </TableCell>
                              <TableCell>{field.byteWidth}</TableCell>
                              <TableCell>{field.fixPointDecimals}</TableCell>
                              <TableCell>
                                <div className="flex gap-1 flex-wrap">
                                  {field.tags.map((tag, i) => (
                                    <Badge key={i} variant="secondary" className="text-xs">
                                      {tag}
                                    </Badge>
                                  ))}
                                </div>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </ScrollArea>
                  </TabsContent>

                  <TabsContent value="mapping">
                    <ScrollArea className="h-96">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Field Name</TableHead>
                            <TableHead>QVD Type</TableHead>
                            <TableHead></TableHead>
                            <TableHead>Power BI Type</TableHead>
                            <TableHead>Notes</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {currentSchema.fields.map((field, idx) => (
                            <TableRow key={idx} data-testid={`row-mapping-${idx + 1}`}>
                              <TableCell className="font-mono font-medium">{field.name}</TableCell>
                              <TableCell>
                                <Badge variant="outline" className="bg-violet-500/10 text-violet-500 border-violet-500/20">
                                  {field.type}
                                </Badge>
                              </TableCell>
                              <TableCell>
                                <ArrowRight className="h-4 w-4 text-muted-foreground" />
                              </TableCell>
                              <TableCell>
                                <Badge className="bg-green-500/10 text-green-600 dark:text-green-400 border-green-500/20">
                                  {field.powerBiType}
                                </Badge>
                              </TableCell>
                              <TableCell className="text-muted-foreground text-sm">
                                {field.powerBiNotes}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </ScrollArea>
                  </TabsContent>

                  <TabsContent value="powerquery">
                    <div className="relative">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="absolute top-2 right-2"
                        onClick={() => copyToClipboard(generatePowerQueryM(currentSchema), "Power Query M code")}
                        data-testid="button-copy-powerquery"
                      >
                        <Copy className="h-4 w-4" />
                      </Button>
                      <ScrollArea className="h-96">
                        <pre className="font-mono text-sm p-4 bg-muted rounded-lg whitespace-pre-wrap">
                          {generatePowerQueryM(currentSchema)}
                        </pre>
                      </ScrollArea>
                    </div>
                  </TabsContent>

                  <TabsContent value="tags">
                    <ScrollArea className="h-96">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {Object.entries(tagDescriptions).map(([tag, desc]) => (
                          <div key={tag} className="p-3 bg-muted rounded-lg">
                            <div className="flex items-center gap-2 mb-1">
                              <Badge variant="secondary" className="font-mono">
                                {tag}
                              </Badge>
                              {currentSchema.fields.some(f => f.tags.includes(tag)) && (
                                <CheckCircle2 className="h-4 w-4 text-green-500" />
                              )}
                            </div>
                            <p className="text-sm text-muted-foreground">{desc}</p>
                          </div>
                        ))}
                      </div>
                    </ScrollArea>
                  </TabsContent>
                </Tabs>
              </CardContent>
            </Card>
          )}
        </>
      )}

      {schemas.length === 0 && (
        <Card>
          <CardContent className="py-12">
            <div className="text-center">
              <Database className="h-12 w-12 text-violet-500/50 mx-auto mb-4" />
              <h3 className="text-lg font-medium mb-2">No Schemas Extracted</h3>
              <p className="text-muted-foreground mb-4">
                Paste QVD XML header content or upload files to extract schema metadata
              </p>
              <Button
                variant="outline"
                onClick={() => loadSample(sampleQvdHeaders[0])}
                data-testid="button-try-sample"
              >
                <FileText className="h-4 w-4 mr-2" />
                Try a Sample
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card className="mt-6">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Info className="h-5 w-5 text-violet-500" />
            QVD Type Reference
          </CardTitle>
          <CardDescription>
            Standard QVD data types and their Power BI equivalents
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ScrollArea className="h-48">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
              {Object.entries(qvdTypeToPowerBi).map(([qvdType, mapping]) => (
                <div key={qvdType} className="p-2 bg-muted rounded border text-sm">
                  <div className="flex items-center gap-2 mb-1">
                    <Badge variant="outline" className="bg-violet-500/10 text-violet-500 border-violet-500/20 text-xs">
                      {qvdType}
                    </Badge>
                    <ArrowRight className="h-3 w-3 text-muted-foreground" />
                    <Badge className="bg-green-500/10 text-green-600 dark:text-green-400 border-green-500/20 text-xs">
                      {mapping.type}
                    </Badge>
                  </div>
                  <p className="text-muted-foreground text-xs">{mapping.notes}</p>
                </div>
              ))}
            </div>
          </ScrollArea>
        </CardContent>
      </Card>
    </div>
  );
}
