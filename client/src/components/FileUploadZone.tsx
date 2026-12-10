import { useCallback, useState } from "react";
import { useDropzone } from "react-dropzone";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import {
  Upload,
  File,
  FileText,
  X,
  CheckCircle2,
  AlertCircle,
  Loader2,
} from "lucide-react";
import { cn } from "@/lib/utils";

interface FileWithPreview extends File {
  preview?: string;
  fileKey?: string;
}

interface FileUploadZoneProps {
  onFilesSelected: (files: File[]) => void;
  onUploadFiles: (files: File[]) => Promise<void>;
  isUploading: boolean;
  acceptedFileTypes?: string[];
  maxFileSize?: number;
  maxFiles?: number;
  uploadProgress?: Record<string, { status: string; progress: number; error?: string }>;
}

const fileTypeInfo: Record<string, { label: string; description: string; color: string; platform?: string }> = {
  qvd: {
    label: "QVD",
    description: "QlikView Data File",
    color: "bg-chart-1/10 text-chart-1 border-chart-1/20",
    platform: "Qlik",
  },
  qvw: {
    label: "QVW",
    description: "QlikView Document",
    color: "bg-chart-3/10 text-chart-3 border-chart-3/20",
    platform: "Qlik",
  },
  qvf: {
    label: "QVF",
    description: "Qlik Sense App",
    color: "bg-chart-4/10 text-chart-4 border-chart-4/20",
    platform: "Qlik",
  },
};

function getFileExtension(filename: string | undefined): string {
  if (!filename) return "";
  return filename.split(".").pop()?.toLowerCase() || "";
}

function formatFileSize(bytes: number): string {
  if (bytes === 0) return "0 Bytes";
  const k = 1024;
  const sizes = ["Bytes", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
}

function getStableFileKey(file: File): string {
  return `${file.name}-${file.lastModified}`;
}

export function FileUploadZone({
  onFilesSelected,
  onUploadFiles,
  isUploading,
  acceptedFileTypes = [".qvd", ".qvw", ".qvf"],
  maxFileSize = 500 * 1024 * 1024,
  maxFiles = 100,
  uploadProgress = {},
}: FileUploadZoneProps) {
  const [files, setFiles] = useState<FileWithPreview[]>([]);
  const [showAll, setShowAll] = useState(false);

  const onDrop = useCallback(
    (acceptedFiles: File[]) => {
      const remaining = maxFiles - files.length;
      const filesToAdd = acceptedFiles.slice(0, Math.max(0, remaining));
      if (filesToAdd.length < acceptedFiles.length) {
        console.warn(`Only ${remaining} files can be added. Max is ${maxFiles}.`);
      }
      const newFiles = filesToAdd.map((file) =>
        Object.assign(file, { fileKey: getStableFileKey(file) })
      );
      setFiles((prev) => [...prev, ...newFiles]);
      onFilesSelected(filesToAdd);
    },
    [onFilesSelected, files.length, maxFiles]
  );

  const { getRootProps, getInputProps, isDragActive, isDragReject } =
    useDropzone({
      onDrop,
      accept: {
        "application/octet-stream": acceptedFileTypes,
      },
      maxSize: maxFileSize,
      maxFiles: maxFiles,
      multiple: true,
    });

  const removeFile = (index: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const handleUpload = async () => {
    if (files.length === 0) return;
    await onUploadFiles(files);
  };

  const clearCompleted = () => {
    setFiles((prev) => prev.filter((f) => {
      const key = getStableFileKey(f);
      return uploadProgress[key]?.status !== "success";
    }));
  };

  return (
    <div className="space-y-4">
      <Card
        className={cn(
          "border-2 border-dashed transition-colors",
          isDragActive && !isDragReject && "border-primary bg-primary/5",
          isDragReject && "border-destructive bg-destructive/5",
          !isDragActive && "border-border hover:border-primary/50"
        )}
      >
        <CardContent className="p-0">
          <div
            {...getRootProps()}
            className="flex flex-col items-center justify-center px-6 py-12 text-center cursor-pointer"
            data-testid="dropzone-area"
          >
            <input {...getInputProps()} data-testid="input-file-upload" />
            <div
              className={cn(
                "mb-4 flex h-16 w-16 items-center justify-center rounded-full transition-colors",
                isDragActive
                  ? "bg-primary/10 text-primary"
                  : "bg-muted text-muted-foreground"
              )}
            >
              <Upload className="h-8 w-8" />
            </div>
            <h3 className="mb-1 text-lg font-semibold">
              {isDragActive
                ? "Drop files here"
                : "Drag & drop Qlik files here"}
            </h3>
            <p className="mb-2 text-sm text-muted-foreground">
              or
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mb-4"
              data-testid="button-browse-files"
              aria-label="Browse files from your computer"
            >
              Browse files
            </Button>
            <div className="flex flex-wrap justify-center gap-2">
              {Object.entries(fileTypeInfo).map(([ext, info]) => (
                <Badge
                  key={ext}
                  variant="outline"
                  className={cn("text-xs", info.color)}
                >
                  .{ext.toUpperCase()}
                </Badge>
              ))}
            </div>
            <p className="mt-3 text-xs text-muted-foreground">
              Maximum file size: {formatFileSize(maxFileSize)}
            </p>
          </div>
        </CardContent>
      </Card>

      {files.length > 0 && (
        <Card>
          <CardContent className="p-4">
            <div className="mb-3 flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-3">
                <h4 className="text-sm font-medium">
                  Selected Files ({files.length})
                </h4>
                {isUploading && (
                  <Badge variant="secondary" className="text-xs">
                    <Loader2 className="h-3 w-3 animate-spin mr-1" />
                    Processing in batches of 5
                  </Badge>
                )}
              </div>
              <div className="flex gap-2">
                {files.length > 10 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowAll(!showAll)}
                    data-testid="button-toggle-files"
                  >
                    {showAll ? "Show Less" : `Show All ${files.length}`}
                  </Button>
                )}
                {files.some((f) => {
                  const key = getStableFileKey(f);
                  return uploadProgress[key]?.status === "success";
                }) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={clearCompleted}
                    data-testid="button-clear-completed"
                  >
                    Clear Completed
                  </Button>
                )}
              </div>
            </div>
            
            {files.length > 20 && (
              <div className="mb-3 grid grid-cols-3 gap-2 text-center text-xs">
                <div className="rounded-md bg-muted p-2">
                  <div className="font-medium text-lg">
                    {Object.values(uploadProgress).filter(p => p.status === 'success').length}
                  </div>
                  <div className="text-muted-foreground">Completed</div>
                </div>
                <div className="rounded-md bg-muted p-2">
                  <div className="font-medium text-lg">
                    {Object.values(uploadProgress).filter(p => p.status === 'uploading').length}
                  </div>
                  <div className="text-muted-foreground">Uploading</div>
                </div>
                <div className="rounded-md bg-muted p-2">
                  <div className="font-medium text-lg">
                    {files.length - Object.keys(uploadProgress).length}
                  </div>
                  <div className="text-muted-foreground">Pending</div>
                </div>
              </div>
            )}
            
            <div className={cn("space-y-2", files.length > 10 && !showAll ? "max-h-[400px] overflow-y-auto" : "")}>
              {(showAll ? files : files.slice(0, 10)).filter(file => file && file.name).map((file, index) => {
                const ext = getFileExtension(file.name);
                const info = fileTypeInfo[ext as keyof typeof fileTypeInfo];
                const fileKey = getStableFileKey(file);
                const progress = uploadProgress[fileKey];
                const fileStatus = progress?.status || "pending";
                
                return (
                  <div
                    key={fileKey}
                    className="flex items-center gap-3 rounded-md border p-3"
                    data-testid={`file-item-${index}`}
                  >
                    <div
                      className={cn(
                        "flex h-10 w-10 shrink-0 items-center justify-center rounded-md",
                        info?.color || "bg-muted text-muted-foreground"
                      )}
                    >
                      <FileText className="h-5 w-5" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="truncate text-sm font-medium">
                          {file.name}
                        </p>
                        {info && (
                          <Badge variant="outline" className="shrink-0 text-xs">
                            {info.label}
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {formatFileSize(file.size)}
                      </p>
                      {fileStatus === "uploading" && (
                        <Progress
                          value={50}
                          className="mt-1 h-1"
                        />
                      )}
                      {progress?.error && (
                        <p className="text-xs text-destructive mt-1">{progress.error}</p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {fileStatus === "pending" && !isUploading && (
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => removeFile(index)}
                          data-testid={`button-remove-file-${index}`}
                        >
                          <X className="h-4 w-4" />
                        </Button>
                      )}
                      {fileStatus === "uploading" && (
                        <Loader2 className="h-4 w-4 animate-spin text-primary" />
                      )}
                      {fileStatus === "success" && (
                        <CheckCircle2 className="h-4 w-4 text-accent" />
                      )}
                      {fileStatus === "error" && (
                        <AlertCircle className="h-4 w-4 text-destructive" />
                      )}
                    </div>
                  </div>
                );
              })}
              {!showAll && files.length > 10 && (
                <Button
                  variant="ghost"
                  className="w-full text-muted-foreground"
                  onClick={() => setShowAll(true)}
                  data-testid="button-show-more"
                >
                  + {files.length - 10} more files
                </Button>
              )}
            </div>
            <div className="mt-4 flex justify-end gap-2">
              {files.length > 0 && !isUploading && (
                <Button
                  variant="outline"
                  onClick={() => setFiles([])}
                  data-testid="button-clear-all"
                >
                  Clear All
                </Button>
              )}
              <Button
                onClick={handleUpload}
                disabled={
                  isUploading ||
                  files.length === 0 ||
                  files.every((f) => {
                    const key = getStableFileKey(f);
                    return uploadProgress[key]?.status === "success";
                  })
                }
                data-testid="button-start-upload"
              >
                {isUploading ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Uploading {files.length} files...
                  </>
                ) : (
                  <>
                    <Upload className="mr-2 h-4 w-4" />
                    Upload {files.length} Files
                  </>
                )}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
