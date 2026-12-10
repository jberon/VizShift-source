import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import {
  Code2,
  Copy,
  Check,
  FileJson,
  Server,
  Upload,
  Download,
  Database,
  BarChart3,
  Shield,
} from "lucide-react";
import { cn } from "@/lib/utils";

interface Endpoint {
  method: "GET" | "POST" | "PUT" | "DELETE" | "PATCH";
  path: string;
  description: string;
  category: string;
  requestBody?: string;
  responseBody: string;
  example?: string;
}

const endpoints: Endpoint[] = [
  {
    method: "GET",
    path: "/api/jobs",
    description: "Retrieve all conversion jobs with their current status and metadata",
    category: "Jobs",
    responseBody: `[
  {
    "id": "uuid-string",
    "name": "Dashboard Name",
    "status": "pending | parsing | converting | generating | completed | failed",
    "priority": "critical | high | normal | low",
    "progress": 0-100,
    "sourceFileName": "file.qvd",
    "sourceFileSize": 1024000,
    "department": "Finance",
    "createdAt": "2024-01-15T10:00:00Z"
  }
]`,
  },
  {
    method: "GET",
    path: "/api/jobs/:id",
    description: "Get detailed information about a specific conversion job",
    category: "Jobs",
    responseBody: `{
  "id": "uuid-string",
  "name": "Dashboard Name",
  "status": "completed",
  "conversionReport": {
    "summary": { ... },
    "qvdMetadata": { ... }
  }
}`,
  },
  {
    method: "POST",
    path: "/api/upload",
    description: "Upload a Qlik file (QVD, QVW, QVF) for conversion",
    category: "Jobs",
    requestBody: `FormData {
  file: File (required),
  priority: "critical | high | normal | low",
  department: string,
  submittedBy: string (portal mode only — when signed in,
    the server records your username and ignores this field),
  category: string,
  tags: string (comma-separated)
}`,
    responseBody: `{
  "id": "uuid-string",
  "name": "Dashboard Name",
  "status": "pending"
}`,
    example: `const formData = new FormData();
formData.append('file', qvdFile);
formData.append('priority', 'high');
formData.append('department', 'Finance');

const response = await fetch('/api/upload', {
  method: 'POST',
  body: formData
});`,
  },
  {
    method: "DELETE",
    path: "/api/jobs/:id",
    description: "Delete a conversion job and its associated files",
    category: "Jobs",
    responseBody: `{ "success": true }`,
  },
  {
    method: "PATCH",
    path: "/api/jobs/:id",
    description: "Update job properties like priority or category",
    category: "Jobs",
    requestBody: `{
  "priority": "critical | high | normal | low",
  "category": "Wave 1",
  "tags": ["tag1", "tag2"]
}`,
    responseBody: `{ "id": "uuid-string", ... }`,
  },
  {
    method: "GET",
    path: "/api/stats",
    description: "Get dashboard statistics including conversion metrics",
    category: "Analytics",
    responseBody: `{
  "totalJobs": 150,
  "completedJobs": 120,
  "failedJobs": 5,
  "pendingJobs": 25,
  "successRate": 96,
  "totalRecordsConverted": 5000000
}`,
  },
  {
    method: "GET",
    path: "/api/audit-logs",
    description: "Retrieve enterprise audit logs for all actions",
    category: "Audit",
    responseBody: `[
  {
    "id": "uuid-string",
    "jobId": "uuid-string",
    "action": "file_uploaded | conversion_started | conversion_completed",
    "details": { ... },
    "ipAddress": "192.168.1.1",
    "createdAt": "2024-01-15T10:00:00Z"
  }
]`,
  },
  {
    method: "GET",
    path: "/api/data-sources",
    description: "List all configured data sources",
    category: "Data Sources",
    responseBody: `[
  {
    "id": "uuid-string",
    "name": "SQL Server Production",
    "type": "sql_server | oracle | postgresql | mysql",
    "host": "server.example.com",
    "credentialStatus": "configured | pending | expired"
  }
]`,
  },
  {
    method: "POST",
    path: "/api/data-sources",
    description: "Add a new data source configuration",
    category: "Data Sources",
    requestBody: `{
  "name": "SQL Server Production",
  "type": "sql_server",
  "host": "server.example.com",
  "port": 1433,
  "database": "production_db"
}`,
    responseBody: `{ "id": "uuid-string", ... }`,
  },
  {
    method: "POST",
    path: "/api/data-sources/:id/test",
    description: "Test connectivity to a data source",
    category: "Data Sources",
    responseBody: `{
  "success": true,
  "message": "Connection successful",
  "latencyMs": 45
}`,
  },
  {
    method: "GET",
    path: "/api/expressions",
    description: "List all Qlik expressions with their DAX translations",
    category: "Expressions",
    responseBody: `[
  {
    "id": "uuid-string",
    "name": "Total Sales",
    "qlikExpression": "Sum(Sales)",
    "daxExpression": "SUM(Sales[Amount])",
    "translationStatus": "translated | needs_review | manual_required"
  }
]`,
  },
  {
    method: "POST",
    path: "/api/expressions/translate",
    description: "Translate a Qlik expression to DAX",
    category: "Expressions",
    requestBody: `{
  "expression": "Sum({<Year={2024}>} Sales)"
}`,
    responseBody: `{
  "original": "Sum({<Year={2024}>} Sales)",
  "translated": "CALCULATE(SUM(Sales), Year = 2024)",
  "confidence": "high",
  "notes": []
}`,
  },
  {
    method: "GET",
    path: "/api/migration-phases",
    description: "Get all migration phases and their status",
    category: "Migration",
    responseBody: `[
  {
    "id": "uuid-string",
    "name": "Wave 1 - Critical Dashboards",
    "waveNumber": 1,
    "status": "planning | in_progress | completed",
    "targetStartDate": "2024-02-01T00:00:00Z"
  }
]`,
  },
  {
    method: "GET",
    path: "/api/export-history",
    description: "Get server-generated file exports owned by and visible to the caller",
    category: "Exports",
    responseBody: `[
  {
    "id": "uuid-string",
    "jobId": "uuid-string",
    "exportType": "pbix | pdf | excel | html_slides",
    "fileName": "Dashboard_Report.pbix",
    "fileSize": 2048000,
    "downloadCount": 3,
    "createdAt": "2024-01-15T10:00:00Z"
  }
]`,
  },
];

const methodColors: Record<string, string> = {
  GET: "bg-green-500/10 text-green-600 border-green-500/20",
  POST: "bg-blue-500/10 text-blue-600 border-blue-500/20",
  PUT: "bg-yellow-500/10 text-yellow-600 border-yellow-500/20",
  PATCH: "bg-orange-500/10 text-orange-600 border-orange-500/20",
  DELETE: "bg-red-500/10 text-red-600 border-red-500/20",
};

function CodeBlock({ code, language = "json" }: { code: string; language?: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="relative group">
      <pre className="bg-muted/50 rounded-md p-4 overflow-x-auto text-sm">
        <code>{code}</code>
      </pre>
      <Button
        variant="ghost"
        size="icon"
        className="absolute top-2 right-2 h-8 w-8 opacity-0 group-hover:opacity-100 transition-opacity"
        onClick={handleCopy}
        data-testid="button-copy-code"
      >
        {copied ? (
          <Check className="h-4 w-4 text-green-500" />
        ) : (
          <Copy className="h-4 w-4" />
        )}
      </Button>
    </div>
  );
}

function EndpointCard({ endpoint }: { endpoint: Endpoint }) {
  return (
    <AccordionItem value={`${endpoint.method}-${endpoint.path}`} className="border rounded-lg px-4 mb-2">
      <AccordionTrigger className="hover:no-underline py-3">
        <div className="flex items-center gap-3 w-full">
          <Badge
            variant="outline"
            className={cn("font-mono text-xs px-2", methodColors[endpoint.method])}
          >
            {endpoint.method}
          </Badge>
          <code className="text-sm font-mono">{endpoint.path}</code>
          <span className="text-sm text-muted-foreground ml-auto mr-4 hidden md:block">
            {endpoint.description}
          </span>
        </div>
      </AccordionTrigger>
      <AccordionContent className="pt-2 pb-4">
        <p className="text-sm text-muted-foreground mb-4 md:hidden">
          {endpoint.description}
        </p>
        
        {endpoint.requestBody && (
          <div className="mb-4">
            <h4 className="text-sm font-medium mb-2 flex items-center gap-2">
              <Upload className="h-4 w-4" />
              Request Body
            </h4>
            <CodeBlock code={endpoint.requestBody} />
          </div>
        )}
        
        <div className="mb-4">
          <h4 className="text-sm font-medium mb-2 flex items-center gap-2">
            <Download className="h-4 w-4" />
            Response
          </h4>
          <CodeBlock code={endpoint.responseBody} />
        </div>

        {endpoint.example && (
          <div>
            <h4 className="text-sm font-medium mb-2 flex items-center gap-2">
              <Code2 className="h-4 w-4" />
              Example
            </h4>
            <CodeBlock code={endpoint.example} language="javascript" />
          </div>
        )}
      </AccordionContent>
    </AccordionItem>
  );
}

export default function ApiDocumentation() {
  const categories = Array.from(new Set(endpoints.map((e) => e.category)));

  return (
    <div className="space-y-6 p-6" data-testid="page-api-docs">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">API Documentation</h1>
        <p className="text-muted-foreground">
          Complete reference for the VizShift REST API
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Base URL</CardTitle>
            <Server className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <code className="text-sm font-mono text-primary">/api</code>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Format</CardTitle>
            <FileJson className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <p className="text-sm">JSON</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Endpoints</CardTitle>
            <BarChart3 className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold">{endpoints.length}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Auth</CardTitle>
            <Shield className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <p className="text-sm">Session-based</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Authentication</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            The VizShift API uses session-based authentication. All requests must include a valid session cookie obtained after logging in.
          </p>
          <CodeBlock
            code={`// Login to obtain session
const response = await fetch('/api/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'user', password: 'pass' }),
  credentials: 'include'
});

// Subsequent requests include credentials
const jobs = await fetch('/api/jobs', {
  credentials: 'include'
});`}
            language="javascript"
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Endpoints</CardTitle>
        </CardHeader>
        <CardContent>
          <Tabs defaultValue={categories[0]} className="w-full">
            <TabsList className="mb-4 flex-wrap h-auto gap-1">
              {categories.map((category) => (
                <TabsTrigger
                  key={category}
                  value={category}
                  data-testid={`tab-${category.toLowerCase().replace(/\s+/g, "-")}`}
                >
                  {category}
                </TabsTrigger>
              ))}
            </TabsList>
            {categories.map((category) => (
              <TabsContent key={category} value={category}>
                <Accordion type="multiple" className="w-full">
                  {endpoints
                    .filter((e) => e.category === category)
                    .map((endpoint) => (
                      <EndpointCard
                        key={`${endpoint.method}-${endpoint.path}`}
                        endpoint={endpoint}
                      />
                    ))}
                </Accordion>
              </TabsContent>
            ))}
          </Tabs>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Error Handling</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            The API uses standard HTTP status codes. Error responses include a message field with details.
          </p>
          <div className="grid gap-3 md:grid-cols-2">
            <div className="flex items-center gap-3 p-3 rounded-lg bg-muted/50">
              <Badge variant="outline" className="bg-green-500/10 text-green-600">200</Badge>
              <span className="text-sm">Success</span>
            </div>
            <div className="flex items-center gap-3 p-3 rounded-lg bg-muted/50">
              <Badge variant="outline" className="bg-blue-500/10 text-blue-600">201</Badge>
              <span className="text-sm">Created</span>
            </div>
            <div className="flex items-center gap-3 p-3 rounded-lg bg-muted/50">
              <Badge variant="outline" className="bg-yellow-500/10 text-yellow-600">400</Badge>
              <span className="text-sm">Bad Request</span>
            </div>
            <div className="flex items-center gap-3 p-3 rounded-lg bg-muted/50">
              <Badge variant="outline" className="bg-orange-500/10 text-orange-600">401</Badge>
              <span className="text-sm">Unauthorized</span>
            </div>
            <div className="flex items-center gap-3 p-3 rounded-lg bg-muted/50">
              <Badge variant="outline" className="bg-red-500/10 text-red-600">404</Badge>
              <span className="text-sm">Not Found</span>
            </div>
            <div className="flex items-center gap-3 p-3 rounded-lg bg-muted/50">
              <Badge variant="outline" className="bg-red-500/10 text-red-600">500</Badge>
              <span className="text-sm">Server Error</span>
            </div>
          </div>
          <CodeBlock
            code={`{
  "error": "Job not found",
  "details": "No conversion job exists with ID: abc123"
}`}
          />
        </CardContent>
      </Card>
    </div>
  );
}
