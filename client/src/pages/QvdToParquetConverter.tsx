import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { QvdParquetPlanResult } from "@shared/analytics";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Progress } from "@/components/ui/progress";
import { useToast } from "@/hooks/use-toast";
import { useDemoMode } from "@/contexts/DemoModeContext";
import {
  FileType,
  Upload,
  Download,
  Play,
  CheckCircle2,
  AlertTriangle,
  Database,
  HardDrive,
  Cloud,
  Zap,
  Settings,
  Layers,
  RefreshCw,
  FileText,
  ArrowRight,
  Info,
  Loader2,
  FolderOpen,
  Table,
  Clock,
  BarChart3
} from "lucide-react";

interface QvdFile {
  id: string;
  name: string;
  size: string;
  rows: number;
  columns: number;
  lastModified: string;
  status: "pending" | "converting" | "completed" | "error";
  progress: number;
  outputFormat: "parquet" | "delta" | "csv";
  compressionRatio?: number;
}

interface ConversionConfig {
  outputFormat: "parquet" | "delta" | "csv";
  compression: "snappy" | "gzip" | "zstd" | "none";
  partitionBy: string[];
  destination: "local" | "azure" | "aws" | "fabric";
}

const demoQvdFiles: QvdFile[] = [
  {
    id: "qvd-1",
    name: "Sales_Transactions_2024.qvd",
    size: "2.4 GB",
    rows: 15234567,
    columns: 28,
    lastModified: "2024-01-28",
    status: "completed",
    progress: 100,
    outputFormat: "parquet",
    compressionRatio: 68
  },
  {
    id: "qvd-2",
    name: "Customer_Master.qvd",
    size: "456 MB",
    rows: 2345678,
    columns: 42,
    lastModified: "2024-01-27",
    status: "completed",
    progress: 100,
    outputFormat: "delta",
    compressionRatio: 72
  },
  {
    id: "qvd-3",
    name: "Product_Catalog.qvd",
    size: "128 MB",
    rows: 456789,
    columns: 18,
    lastModified: "2024-01-26",
    status: "completed",
    progress: 100,
    outputFormat: "parquet",
    compressionRatio: 75
  },
  {
    id: "qvd-4",
    name: "Inventory_Snapshot.qvd",
    size: "890 MB",
    rows: 8765432,
    columns: 15,
    lastModified: "2024-01-28",
    status: "pending",
    progress: 0,
    outputFormat: "parquet"
  },
  {
    id: "qvd-5",
    name: "HR_Employee_Data.qvd",
    size: "67 MB",
    rows: 125000,
    columns: 35,
    lastModified: "2024-01-25",
    status: "pending",
    progress: 0,
    outputFormat: "delta"
  }
];

export default function QvdToParquetConverter() {
  const { toast } = useToast();
  const { isDemoMode } = useDemoMode();
  const [activeTab, setActiveTab] = useState("files");
  const [files, setFiles] = useState<QvdFile[]>(demoQvdFiles);
  const [isConverting, setIsConverting] = useState(false);
  const [config, setConfig] = useState<ConversionConfig>({
    outputFormat: "parquet",
    compression: "snappy",
    partitionBy: [],
    destination: "local"
  });

  const pendingFiles = files.filter(f => f.status === "pending");
  const completedFiles = files.filter(f => f.status === "completed");

  const SIZE_UNITS: Record<string, number> = { kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3, tb: 1024 ** 4 };
  const parseSizeToBytes = (sizeStr: string): number => {
    const match = /^([\d.]+)\s*(kb|mb|gb|tb)$/i.exec(sizeStr.trim());
    if (!match) return 0;
    return Math.round(parseFloat(match[1]) * (SIZE_UNITS[match[2].toLowerCase()] || 1));
  };

  const convertMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/analytics/qvd-parquet-plan", {
        files: pendingFiles.map((f) => ({
          id: f.id,
          name: f.name,
          sizeBytes: parseSizeToBytes(f.size),
          rows: f.rows,
          columns: f.columns,
        })),
        config: {
          outputFormat: config.outputFormat,
          compression: config.compression,
          partitionBy: config.partitionBy,
          destination: config.destination,
        },
      });
      return (await res.json()) as QvdParquetPlanResult;
    },
    onMutate: () => {
      setIsConverting(true);
      setFiles((prev) =>
        prev.map((f) =>
          pendingFiles.find((p) => p.id === f.id)
            ? { ...f, status: "converting" as const, progress: 50 }
            : f,
        ),
      );
    },
    onSuccess: (data) => {
      const ratioById = new Map(data.plan.map((p) => [p.id, p.compressionRatio]));
      setFiles((prev) =>
        prev.map((f) => {
          const ratio = ratioById.get(f.id);
          if (ratio === undefined) return f;
          return {
            ...f,
            status: "completed" as const,
            progress: 100,
            outputFormat: config.outputFormat,
            compressionRatio: ratio,
          };
        }),
      );
      toast({
        title: "Conversion plan ready",
        description: `${data.totals.fileCount} files planned · ${data.totals.savingsPercent}% savings · destination ${config.destination}`,
      });
    },
    onError: (err) => {
      setFiles((prev) =>
        prev.map((f) => (f.status === "converting" ? { ...f, status: "pending" as const, progress: 0 } : f)),
      );
      toast({
        title: "Conversion failed",
        description: err instanceof Error ? err.message : "Unknown error",
        variant: "destructive",
      });
    },
    onSettled: () => {
      setIsConverting(false);
    },
  });

  const handleConvertAll = () => {
    if (pendingFiles.length === 0) return;
    convertMutation.mutate();
  };

  const totalRows = files.reduce((sum, f) => sum + f.rows, 0);
  const avgCompression = completedFiles.length > 0 
    ? Math.round(completedFiles.reduce((sum, f) => sum + (f.compressionRatio || 0), 0) / completedFiles.length)
    : 0;

  return (
    <ScrollArea className="h-[calc(100vh-4rem)]">
      <div className="p-6 space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <div className="flex items-center gap-3 mb-2">
              <div className="p-2 rounded-lg bg-cyan-500/10">
                <FileType className="h-6 w-6 text-cyan-500" />
              </div>
              <h1 className="text-2xl font-bold">QVD to Parquet Converter</h1>
              <Badge className="bg-cyan-500/10 text-cyan-500">
                Automation
              </Badge>
            </div>
            <p className="text-muted-foreground">
              Convert Qlik QVD files to Parquet, Delta Lake, or CSV for modern data lake architectures
            </p>
          </div>
          <Button 
            onClick={handleConvertAll}
            disabled={isConverting || pendingFiles.length === 0}
            data-testid="button-convert-all"
          >
            {isConverting ? (
              <>
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                Converting...
              </>
            ) : (
              <>
                <Play className="h-4 w-4 mr-2" />
                Convert All ({pendingFiles.length})
              </>
            )}
          </Button>
        </div>

        <div className="grid grid-cols-4 gap-4">
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-blue-500/10">
                  <FolderOpen className="h-5 w-5 text-blue-500" />
                </div>
                <div>
                  <p className="text-2xl font-bold">{files.length}</p>
                  <p className="text-sm text-muted-foreground">QVD Files</p>
                </div>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-green-500/10">
                  <Table className="h-5 w-5 text-green-500" />
                </div>
                <div>
                  <p className="text-2xl font-bold">{(totalRows / 1000000).toFixed(1)}M</p>
                  <p className="text-sm text-muted-foreground">Total Rows</p>
                </div>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-violet-500/10">
                  <CheckCircle2 className="h-5 w-5 text-violet-500" />
                </div>
                <div>
                  <p className="text-2xl font-bold">{completedFiles.length}</p>
                  <p className="text-sm text-muted-foreground">Converted</p>
                </div>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-orange-500/10">
                  <BarChart3 className="h-5 w-5 text-orange-500" />
                </div>
                <div>
                  <p className="text-2xl font-bold">{avgCompression}%</p>
                  <p className="text-sm text-muted-foreground">Compression</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList>
            <TabsTrigger value="files" data-testid="tab-files">
              <FileText className="h-4 w-4 mr-2" />
              QVD Files
            </TabsTrigger>
            <TabsTrigger value="config" data-testid="tab-config">
              <Settings className="h-4 w-4 mr-2" />
              Configuration
            </TabsTrigger>
            <TabsTrigger value="destinations" data-testid="tab-destinations">
              <Cloud className="h-4 w-4 mr-2" />
              Destinations
            </TabsTrigger>
            <TabsTrigger value="schema" data-testid="tab-schema">
              <Database className="h-4 w-4 mr-2" />
              Schema Mapping
            </TabsTrigger>
          </TabsList>

          <TabsContent value="files" className="space-y-4">
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle>QVD File Queue</CardTitle>
                    <CardDescription>
                      Upload or select QVD files for conversion
                    </CardDescription>
                  </div>
                  <Button variant="outline" size="sm" data-testid="button-upload">
                    <Upload className="h-4 w-4 mr-2" />
                    Upload QVD Files
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {files.map(file => (
                    <div 
                      key={file.id}
                      className={`p-4 rounded-lg border ${
                        file.status === "completed" ? "border-green-500/30 bg-green-500/5" :
                        file.status === "converting" ? "border-cyan-500/30 bg-cyan-500/5" :
                        "border-border"
                      }`}
                      data-testid={`file-card-${file.id}`}
                    >
                      <div className="flex items-center gap-4">
                        <div className="p-2 rounded-lg bg-muted">
                          <FileType className="h-5 w-5" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 mb-1">
                            <h3 className="font-medium truncate">{file.name}</h3>
                            {file.status === "completed" && (
                              <Badge className="bg-green-500/10 text-green-500">
                                <CheckCircle2 className="h-3 w-3 mr-1" />
                                Converted
                              </Badge>
                            )}
                            {file.status === "converting" && (
                              <Badge className="bg-cyan-500/10 text-cyan-500">
                                <RefreshCw className="h-3 w-3 mr-1 animate-spin" />
                                Converting
                              </Badge>
                            )}
                            {file.status === "pending" && (
                              <Badge variant="secondary">Pending</Badge>
                            )}
                          </div>
                          <div className="flex items-center gap-4 text-sm text-muted-foreground">
                            <span>{file.size}</span>
                            <span>{file.rows.toLocaleString()} rows</span>
                            <span>{file.columns} columns</span>
                            <span className="flex items-center gap-1">
                              <Clock className="h-3 w-3" />
                              {file.lastModified}
                            </span>
                          </div>
                          {file.status === "converting" && (
                            <Progress value={file.progress} className="h-2 mt-2" />
                          )}
                        </div>
                        <div className="flex items-center gap-4">
                          <div className="text-right">
                            <Badge variant="outline">{file.outputFormat.toUpperCase()}</Badge>
                            {file.compressionRatio && (
                              <p className="text-xs text-muted-foreground mt-1">
                                {file.compressionRatio}% smaller
                              </p>
                            )}
                          </div>
                          {file.status === "completed" && (
                            <Button variant="ghost" size="sm" data-testid={`button-download-${file.id}`}>
                              <Download className="h-4 w-4" />
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="config" className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Layers className="h-5 w-5" />
                    Output Format
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {[
                    { value: "parquet", label: "Apache Parquet", desc: "Columnar format, best for analytics" },
                    { value: "delta", label: "Delta Lake", desc: "ACID transactions, time travel support" },
                    { value: "csv", label: "CSV", desc: "Universal compatibility, larger size" }
                  ].map(format => (
                    <div 
                      key={format.value}
                      className={`p-3 rounded-lg border cursor-pointer transition-colors ${
                        config.outputFormat === format.value 
                          ? "border-cyan-500 bg-cyan-500/5" 
                          : "hover:border-cyan-500/50"
                      }`}
                      onClick={() => setConfig(prev => ({ ...prev, outputFormat: format.value as ConversionConfig["outputFormat"] }))}
                      data-testid={`format-${format.value}`}
                    >
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="font-medium">{format.label}</p>
                          <p className="text-sm text-muted-foreground">{format.desc}</p>
                        </div>
                        {config.outputFormat === format.value && (
                          <CheckCircle2 className="h-5 w-5 text-cyan-500" />
                        )}
                      </div>
                    </div>
                  ))}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Zap className="h-5 w-5" />
                    Compression
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {[
                    { value: "snappy", label: "Snappy", desc: "Fast compression, good balance" },
                    { value: "gzip", label: "GZIP", desc: "Higher compression, slower" },
                    { value: "zstd", label: "ZSTD", desc: "Best compression ratio" },
                    { value: "none", label: "None", desc: "No compression, fastest" }
                  ].map(comp => (
                    <div 
                      key={comp.value}
                      className={`p-3 rounded-lg border cursor-pointer transition-colors ${
                        config.compression === comp.value 
                          ? "border-cyan-500 bg-cyan-500/5" 
                          : "hover:border-cyan-500/50"
                      }`}
                      onClick={() => setConfig(prev => ({ ...prev, compression: comp.value as ConversionConfig["compression"] }))}
                      data-testid={`compression-${comp.value}`}
                    >
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="font-medium">{comp.label}</p>
                          <p className="text-sm text-muted-foreground">{comp.desc}</p>
                        </div>
                        {config.compression === comp.value && (
                          <CheckCircle2 className="h-5 w-5 text-cyan-500" />
                        )}
                      </div>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="destinations" className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              {[
                { id: "local", label: "Local Download", icon: HardDrive, desc: "Download converted files directly" },
                { id: "azure", label: "Azure Data Lake", icon: Cloud, desc: "Upload to Azure Storage Gen2" },
                { id: "aws", label: "Amazon S3", icon: Cloud, desc: "Upload to AWS S3 bucket" },
                { id: "fabric", label: "Microsoft Fabric", icon: Layers, desc: "Direct to Fabric Lakehouse" }
              ].map(dest => (
                <Card 
                  key={dest.id}
                  className={`cursor-pointer transition-all ${
                    config.destination === dest.id 
                      ? "border-cyan-500 bg-cyan-500/5" 
                      : "hover:border-cyan-500/50"
                  }`}
                  onClick={() => setConfig(prev => ({ ...prev, destination: dest.id as ConversionConfig["destination"] }))}
                  data-testid={`destination-${dest.id}`}
                >
                  <CardContent className="p-6">
                    <div className="flex items-start gap-4">
                      <div className="p-3 rounded-lg bg-muted">
                        <dest.icon className="h-6 w-6" />
                      </div>
                      <div className="flex-1">
                        <h3 className="font-medium mb-1">{dest.label}</h3>
                        <p className="text-sm text-muted-foreground">{dest.desc}</p>
                      </div>
                      {config.destination === dest.id && (
                        <CheckCircle2 className="h-5 w-5 text-cyan-500" />
                      )}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </TabsContent>

          <TabsContent value="schema" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Database className="h-5 w-5" />
                  Automatic Schema Detection
                </CardTitle>
                <CardDescription>
                  QVD metadata is automatically extracted and mapped to target schema
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  <div className="p-4 rounded-lg bg-muted/50">
                    <h3 className="font-medium mb-3">Sales_Transactions_2024.qvd Schema</h3>
                    <div className="grid grid-cols-3 gap-2 text-sm">
                      {[
                        { name: "TransactionID", qvdType: "Integer", parquetType: "INT64" },
                        { name: "CustomerID", qvdType: "String", parquetType: "STRING" },
                        { name: "OrderDate", qvdType: "Dual", parquetType: "TIMESTAMP" },
                        { name: "Amount", qvdType: "Real", parquetType: "DOUBLE" },
                        { name: "Region", qvdType: "String", parquetType: "STRING" },
                        { name: "ProductCode", qvdType: "String", parquetType: "STRING" }
                      ].map((col, i) => (
                        <div key={i} className="flex items-center gap-2 p-2 rounded bg-background">
                          <span className="font-mono text-xs">{col.name}</span>
                          <ArrowRight className="h-3 w-3 text-muted-foreground" />
                          <Badge variant="secondary" className="text-xs">{col.parquetType}</Badge>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="flex items-start gap-3 p-3 rounded-lg border border-blue-500/20 bg-blue-500/5">
                    <Info className="h-5 w-5 text-blue-500 mt-0.5" />
                    <div className="text-sm">
                      <p className="font-medium text-blue-600">Automatic Type Mapping</p>
                      <p className="text-muted-foreground">
                        QVD Dual types are converted to appropriate timestamp or numeric types based on content analysis.
                        String fields are optimized with dictionary encoding where beneficial.
                      </p>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </ScrollArea>
  );
}
