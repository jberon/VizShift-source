import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { useToast } from "@/hooks/use-toast";
import {
  Code2,
  Copy,
  ExternalLink,
  Key,
  Lock,
  Server,
  Zap,
  Database,
  Shield,
  FileCode,
  Globe,
  Terminal,
  BookOpen,
  Play,
  CheckCircle2,
  Info
} from "lucide-react";

const qlikApis = [
  {
    name: "Qlik Engine API",
    description: "WebSocket-based JSON-RPC API for interacting with Qlik Associative Engine",
    icon: Zap,
    category: "Core",
    endpoints: [
      { method: "OpenDoc", description: "Open an app by ID", example: "ws://server/app/{appId}" },
      { method: "CreateSessionApp", description: "Create a temporary session app", example: "ws://server/app/SessionApp_{guid}" },
      { method: "GetActiveDoc", description: "Get the currently active document", example: "JSON-RPC method call" },
      { method: "Evaluate", description: "Evaluate an expression", example: '{"method": "Evaluate", "params": {"qExpression": "=Sum(Sales)"}}' }
    ],
    codeExample: `// JavaScript - Connect to Qlik Engine API
const enigma = require('enigma.js');
const schema = require('enigma.js/schemas/12.612.0.json');

const session = enigma.create({
  schema,
  url: 'wss://your-server.com/app/{appId}',
  createSocket: (url) => new WebSocket(url)
});

const global = await session.open();
const app = await global.openDoc('your-app-id');
const layout = await app.getAppLayout();
console.log('App loaded:', layout.qTitle);`,
    pythonExample: `# Python - Connect to Qlik Engine API
from websocket import create_connection
import json

ws = create_connection("wss://your-server.com/app/{appId}")

# Send JSON-RPC request
request = {
    "jsonrpc": "2.0",
    "id": 1,
    "method": "OpenDoc",
    "handle": -1,
    "params": ["your-app-id"]
}

ws.send(json.dumps(request))
result = json.loads(ws.recv())
print("App opened:", result)`
  },
  {
    name: "Qlik Repository API (QRS)",
    description: "RESTful API for managing Qlik Sense repository objects",
    icon: Database,
    category: "Management",
    endpoints: [
      { method: "GET /qrs/app", description: "List all apps", example: "/qrs/app?filter=name eq 'Sales'" },
      { method: "GET /qrs/user", description: "List all users", example: "/qrs/user?filter=userDirectory eq 'DOMAIN'" },
      { method: "POST /qrs/app/import", description: "Import an app", example: "Multipart form data with .qvf file" },
      { method: "DELETE /qrs/app/{id}", description: "Delete an app", example: "DELETE /qrs/app/{guid}" }
    ],
    codeExample: `// JavaScript - QRS API with certificates
const https = require('https');
const fs = require('fs');

const options = {
  hostname: 'your-server.com',
  port: 4242,
  path: '/qrs/app?xrfkey=abcdefghijklmnop',
  method: 'GET',
  headers: {
    'X-Qlik-Xrfkey': 'abcdefghijklmnop',
    'X-Qlik-User': 'UserDirectory=INTERNAL;UserId=sa_api'
  },
  key: fs.readFileSync('client_key.pem'),
  cert: fs.readFileSync('client.pem'),
  ca: fs.readFileSync('root.pem')
};

const req = https.request(options, (res) => {
  let data = '';
  res.on('data', (chunk) => data += chunk);
  res.on('end', () => console.log(JSON.parse(data)));
});

req.end();`,
    pythonExample: `# Python - QRS API with certificates
import requests

cert = ('client.pem', 'client_key.pem')
headers = {
    'X-Qlik-Xrfkey': 'abcdefghijklmnop',
    'X-Qlik-User': 'UserDirectory=INTERNAL;UserId=sa_api',
    'Content-Type': 'application/json'
}

response = requests.get(
    'https://your-server.com:4242/qrs/app?xrfkey=abcdefghijklmnop',
    headers=headers,
    cert=cert,
    verify='root.pem'
)

apps = response.json()
for app in apps:
    print(f"App: {app['name']} - ID: {app['id']}")`
  },
  {
    name: "Qlik Proxy API",
    description: "API for managing user sessions and authentication",
    icon: Shield,
    category: "Security",
    endpoints: [
      { method: "GET /qps/user", description: "Get current user information", example: "/qps/{virtual_proxy}/user" },
      { method: "DELETE /qps/session/{id}", description: "Terminate a user session", example: "DELETE /qps/session/{sessionId}" },
      { method: "GET /qps/session", description: "List active sessions", example: "/qps/session?xrfkey=..." }
    ],
    codeExample: `// JavaScript - Qlik Proxy API
const https = require('https');

const options = {
  hostname: 'your-server.com',
  path: '/qps/session?xrfkey=abcdefghijklmnop',
  method: 'GET',
  headers: {
    'X-Qlik-Xrfkey': 'abcdefghijklmnop',
    'Cookie': 'X-Qlik-Session=your-session-cookie'
  }
};

https.request(options, (res) => {
  let data = '';
  res.on('data', (chunk) => data += chunk);
  res.on('end', () => {
    const sessions = JSON.parse(data);
    console.log('Active sessions:', sessions.length);
  });
}).end();`,
    pythonExample: `# Python - Qlik Proxy API
import requests

headers = {
    'X-Qlik-Xrfkey': 'abcdefghijklmnop'
}

cookies = {
    'X-Qlik-Session': 'your-session-cookie'
}

response = requests.get(
    'https://your-server.com/qps/session?xrfkey=abcdefghijklmnop',
    headers=headers,
    cookies=cookies,
    verify=False
)

sessions = response.json()
print(f"Active sessions: {len(sessions)}")`
  }
];

const qlikAuthMethods = [
  {
    name: "Certificate Authentication",
    description: "Use client certificates for server-to-server communication",
    icon: Lock,
    details: [
      "Export certificates from QMC (Qlik Management Console)",
      "Required files: client.pem, client_key.pem, root.pem",
      "Used for backend integrations and automated tasks",
      "Most secure option for production environments"
    ],
    example: `// Certificate paths
const cert = {
  key: fs.readFileSync('client_key.pem'),
  cert: fs.readFileSync('client.pem'),
  ca: fs.readFileSync('root.pem')
};`
  },
  {
    name: "JWT Authentication",
    description: "JSON Web Tokens for stateless authentication",
    icon: Key,
    details: [
      "Configure virtual proxy for JWT authentication",
      "Include user claims in the token payload",
      "Set appropriate token expiration times",
      "Sign tokens with a shared secret or RSA key"
    ],
    example: `// JWT token creation
const jwt = require('jsonwebtoken');

const token = jwt.sign({
  UserId: 'john.doe',
  UserDirectory: 'COMPANY',
  Groups: ['Sales', 'Marketing']
}, 'your-secret-key', { expiresIn: '1h' });`
  },
  {
    name: "Windows Authentication",
    description: "Integrated Windows authentication (NTLM/Kerberos)",
    icon: Shield,
    details: [
      "Requires Windows domain environment",
      "Seamless SSO for domain users",
      "Configure SPNs for Kerberos delegation",
      "Virtual proxy must be set to Windows auth"
    ],
    example: `// Windows auth headers
const options = {
  auth: {
    user: 'DOMAIN\\\\username',
    pass: 'password',
    sendImmediately: true
  }
};`
  }
];

const powerBiApis = [
  {
    name: "Power BI REST API",
    description: "RESTful API for managing Power BI resources programmatically",
    icon: Globe,
    category: "Core",
    endpoints: [
      { method: "GET /groups", description: "List workspaces", example: "GET https://api.powerbi.com/v1.0/myorg/groups" },
      { method: "GET /reports", description: "List reports in workspace", example: "GET /v1.0/myorg/groups/{groupId}/reports" },
      { method: "POST /datasets/{id}/refreshes", description: "Trigger dataset refresh", example: "POST with optional parameters" },
      { method: "GET /dashboards", description: "List dashboards", example: "GET /v1.0/myorg/groups/{groupId}/dashboards" }
    ],
    codeExample: `// JavaScript - Power BI REST API
const axios = require('axios');

const accessToken = 'your-access-token';

const response = await axios.get(
  'https://api.powerbi.com/v1.0/myorg/groups',
  {
    headers: {
      'Authorization': \`Bearer \${accessToken}\`,
      'Content-Type': 'application/json'
    }
  }
);

const workspaces = response.data.value;
workspaces.forEach(ws => {
  console.log(\`Workspace: \${ws.name} - ID: \${ws.id}\`);
});`,
    pythonExample: `# Python - Power BI REST API
import requests

access_token = 'your-access-token'

headers = {
    'Authorization': f'Bearer {access_token}',
    'Content-Type': 'application/json'
}

response = requests.get(
    'https://api.powerbi.com/v1.0/myorg/groups',
    headers=headers
)

workspaces = response.json()['value']
for ws in workspaces:
    print(f"Workspace: {ws['name']} - ID: {ws['id']}")`
  },
  {
    name: "Admin API",
    description: "Administrative operations for tenant-wide management",
    icon: Server,
    category: "Administration",
    endpoints: [
      { method: "GET /admin/groups", description: "List all workspaces in tenant", example: "Requires admin permissions" },
      { method: "GET /admin/reports", description: "List all reports in tenant", example: "Includes usage metrics" },
      { method: "GET /admin/datasets", description: "List all datasets", example: "With ownership info" },
      { method: "GET /admin/capacities", description: "List Premium capacities", example: "Capacity utilization data" }
    ],
    codeExample: `// JavaScript - Power BI Admin API
const axios = require('axios');

const adminApiUrl = 'https://api.powerbi.com/v1.0/myorg/admin';

// Get all workspaces in tenant
const workspaces = await axios.get(
  \`\${adminApiUrl}/groups?$top=100\`,
  {
    headers: {
      'Authorization': \`Bearer \${accessToken}\`
    }
  }
);

// Get activity events
const activities = await axios.get(
  \`\${adminApiUrl}/activityevents\`,
  {
    headers: {
      'Authorization': \`Bearer \${accessToken}\`
    },
    params: {
      startDateTime: "'2024-01-01T00:00:00'",
      endDateTime: "'2024-01-31T23:59:59'"
    }
  }
);`,
    pythonExample: `# Python - Power BI Admin API
import requests

admin_url = 'https://api.powerbi.com/v1.0/myorg/admin'
headers = {'Authorization': f'Bearer {access_token}'}

# Get all workspaces
workspaces = requests.get(
    f'{admin_url}/groups?$top=100',
    headers=headers
).json()

# Get workspace info with users
for ws in workspaces['value']:
    users = requests.get(
        f'{admin_url}/groups/{ws["id"]}/users',
        headers=headers
    ).json()
    print(f"{ws['name']}: {len(users['value'])} users")`
  },
  {
    name: "Embedding API",
    description: "Embed Power BI content in custom applications",
    icon: FileCode,
    category: "Integration",
    endpoints: [
      { method: "POST /GenerateToken", description: "Generate embed token", example: "For reports, dashboards, tiles" },
      { method: "GET /reports/{id}", description: "Get report details for embedding", example: "Returns embedUrl" },
      { method: "POST /reports/{id}/Clone", description: "Clone report to workspace", example: "For template distribution" }
    ],
    codeExample: `// JavaScript - Power BI Embedding
const powerbi = require('powerbi-client');

// Generate embed token (server-side)
const embedToken = await axios.post(
  \`https://api.powerbi.com/v1.0/myorg/groups/\${groupId}/reports/\${reportId}/GenerateToken\`,
  { accessLevel: 'View' },
  { headers: { 'Authorization': \`Bearer \${accessToken}\` }}
);

// Embed report (client-side)
const embedConfig = {
  type: 'report',
  id: reportId,
  embedUrl: embedUrl,
  accessToken: embedToken.data.token,
  tokenType: powerbi.models.TokenType.Embed,
  settings: {
    panes: {
      filters: { visible: false },
      pageNavigation: { visible: true }
    }
  }
};

const report = powerbi.embed(container, embedConfig);`,
    pythonExample: `# Python - Generate Embed Token
import requests

def generate_embed_token(group_id, report_id, access_token):
    url = f'https://api.powerbi.com/v1.0/myorg/groups/{group_id}/reports/{report_id}/GenerateToken'
    
    headers = {
        'Authorization': f'Bearer {access_token}',
        'Content-Type': 'application/json'
    }
    
    body = {
        'accessLevel': 'View',
        'allowSaveAs': False
    }
    
    response = requests.post(url, headers=headers, json=body)
    return response.json()['token']

# Get embed configuration
embed_token = generate_embed_token(group_id, report_id, access_token)
print(f"Embed Token: {embed_token[:50]}...")`
  },
  {
    name: "Push Datasets API",
    description: "Push data directly to Power BI datasets in real-time",
    icon: Database,
    category: "Data",
    endpoints: [
      { method: "POST /datasets", description: "Create push dataset", example: "Define schema with tables and columns" },
      { method: "POST /datasets/{id}/tables/{name}/rows", description: "Push rows to table", example: "Up to 10,000 rows per request" },
      { method: "DELETE /datasets/{id}/tables/{name}/rows", description: "Clear table data", example: "Removes all rows" }
    ],
    codeExample: `// JavaScript - Push Dataset API
const axios = require('axios');

// Create push dataset
const datasetDefinition = {
  name: 'Real-Time Sales',
  defaultMode: 'Push',
  tables: [{
    name: 'Sales',
    columns: [
      { name: 'Date', dataType: 'DateTime' },
      { name: 'Product', dataType: 'String' },
      { name: 'Amount', dataType: 'Double' }
    ]
  }]
};

const dataset = await axios.post(
  \`https://api.powerbi.com/v1.0/myorg/groups/\${groupId}/datasets\`,
  datasetDefinition,
  { headers: { 'Authorization': \`Bearer \${accessToken}\` }}
);

// Push rows
const rows = [
  { Date: new Date().toISOString(), Product: 'Widget A', Amount: 150.00 },
  { Date: new Date().toISOString(), Product: 'Widget B', Amount: 275.50 }
];

await axios.post(
  \`https://api.powerbi.com/v1.0/myorg/groups/\${groupId}/datasets/\${dataset.data.id}/tables/Sales/rows\`,
  { rows },
  { headers: { 'Authorization': \`Bearer \${accessToken}\` }}
);`,
    pythonExample: `# Python - Push Dataset API
import requests
from datetime import datetime

# Create push dataset
dataset_def = {
    'name': 'Real-Time Sales',
    'defaultMode': 'Push',
    'tables': [{
        'name': 'Sales',
        'columns': [
            {'name': 'Date', 'dataType': 'DateTime'},
            {'name': 'Product', 'dataType': 'String'},
            {'name': 'Amount', 'dataType': 'Double'}
        ]
    }]
}

dataset = requests.post(
    f'https://api.powerbi.com/v1.0/myorg/groups/{group_id}/datasets',
    headers={'Authorization': f'Bearer {access_token}'},
    json=dataset_def
).json()

# Push rows
rows = [
    {'Date': datetime.now().isoformat(), 'Product': 'Widget A', 'Amount': 150.00},
    {'Date': datetime.now().isoformat(), 'Product': 'Widget B', 'Amount': 275.50}
]

requests.post(
    f'https://api.powerbi.com/v1.0/myorg/groups/{group_id}/datasets/{dataset["id"]}/tables/Sales/rows',
    headers={'Authorization': f'Bearer {access_token}'},
    json={'rows': rows}
)`
  }
];

const powerBiAuth = {
  oauth2: {
    title: "OAuth2 Authentication Flow",
    description: "Standard OAuth2 flow for Power BI API access",
    steps: [
      "Register an application in Azure AD",
      "Configure API permissions for Power BI Service",
      "Implement authorization code flow or client credentials",
      "Exchange authorization code for access token",
      "Use access token in API requests"
    ],
    codeExample: `// OAuth2 Client Credentials Flow
const msal = require('@azure/msal-node');

const config = {
  auth: {
    clientId: 'your-client-id',
    authority: 'https://login.microsoftonline.com/your-tenant-id',
    clientSecret: 'your-client-secret'
  }
};

const cca = new msal.ConfidentialClientApplication(config);

const tokenRequest = {
  scopes: ['https://analysis.windows.net/powerbi/api/.default']
};

const response = await cca.acquireTokenByClientCredential(tokenRequest);
const accessToken = response.accessToken;`
  },
  servicePrincipal: {
    title: "Service Principal Setup",
    description: "Configure service principal for automated access",
    steps: [
      "Create Azure AD App Registration",
      "Generate client secret or certificate",
      "Add service principal to Power BI workspace",
      "Enable service principal in Power BI Admin Portal",
      "Grant necessary API permissions"
    ],
    codeExample: `// Python - Service Principal Authentication
from azure.identity import ClientSecretCredential
import requests

tenant_id = 'your-tenant-id'
client_id = 'your-client-id'
client_secret = 'your-client-secret'

credential = ClientSecretCredential(
    tenant_id=tenant_id,
    client_id=client_id,
    client_secret=client_secret
)

# Get token for Power BI API
token = credential.get_token('https://analysis.windows.net/powerbi/api/.default')
access_token = token.token

# Use in API calls
headers = {'Authorization': f'Bearer {access_token}'}
response = requests.get(
    'https://api.powerbi.com/v1.0/myorg/groups',
    headers=headers
)`
  }
};

const documentationLinks = {
  qlik: [
    { name: "Qlik Engine API Reference", url: "https://qlik.dev/apis/json-rpc/qix" },
    { name: "QRS API Reference", url: "https://help.qlik.com/en-US/sense-developer/APIs/RepositoryServiceAPI" },
    { name: "Enigma.js Library", url: "https://github.com/qlik-oss/enigma.js" },
    { name: "Qlik Developer Portal", url: "https://qlik.dev" }
  ],
  powerbi: [
    { name: "Power BI REST API Reference", url: "https://docs.microsoft.com/en-us/rest/api/power-bi" },
    { name: "Power BI Embedded Documentation", url: "https://docs.microsoft.com/en-us/power-bi/developer/embedded" },
    { name: "MSAL.js Library", url: "https://github.com/AzureAD/microsoft-authentication-library-for-js" },
    { name: "Power BI Developer Center", url: "https://powerbi.microsoft.com/developers" }
  ]
};

export default function ApiIntegrationGuide() {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState("qlik");
  const [codeLanguage, setCodeLanguage] = useState<"javascript" | "python">("javascript");

  const copyToClipboard = (text: string, description: string) => {
    navigator.clipboard.writeText(text);
    toast({
      title: "Copied to clipboard",
      description: description
    });
  };

  return (
    <div className="container mx-auto py-6 px-4 max-w-7xl">
      <div className="mb-8">
        <div className="flex items-center gap-3 mb-2">
          <div className="p-2 bg-primary/10 rounded-lg">
            <Code2 className="h-6 w-6 text-primary" />
          </div>
          <h1 className="text-3xl font-bold">API Integration Guide</h1>
        </div>
        <p className="text-muted-foreground text-lg">
          Comprehensive documentation for Qlik and Power BI API connections, authentication methods, and code examples.
        </p>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
        <TabsList className="grid w-full grid-cols-2 max-w-md">
          <TabsTrigger value="qlik" data-testid="tab-qlik-apis" className="gap-2">
            <Zap className="h-4 w-4" />
            Qlik APIs
          </TabsTrigger>
          <TabsTrigger value="powerbi" data-testid="tab-powerbi-apis" className="gap-2">
            <Globe className="h-4 w-4" />
            Power BI APIs
          </TabsTrigger>
        </TabsList>

        <TabsContent value="qlik" className="space-y-6">
          <Card className="bg-blue-500/10 border-blue-500/20">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-blue-600 dark:text-blue-400">
                <Zap className="h-5 w-5" />
                Qlik API Documentation
              </CardTitle>
              <CardDescription>
                Connect to Qlik Sense through Engine API, Repository API, and Proxy API for comprehensive platform integration.
              </CardDescription>
            </CardHeader>
          </Card>

          <div className="flex items-center gap-4 mb-4">
            <span className="text-sm font-medium">Code Examples:</span>
            <div className="flex gap-2">
              <Button
                variant={codeLanguage === "javascript" ? "default" : "outline"}
                size="sm"
                onClick={() => setCodeLanguage("javascript")}
                data-testid="button-qlik-javascript"
              >
                <Terminal className="h-4 w-4 mr-1" />
                JavaScript
              </Button>
              <Button
                variant={codeLanguage === "python" ? "default" : "outline"}
                size="sm"
                onClick={() => setCodeLanguage("python")}
                data-testid="button-qlik-python"
              >
                <FileCode className="h-4 w-4 mr-1" />
                Python
              </Button>
            </div>
          </div>

          <div className="grid gap-6">
            {qlikApis.map((api) => (
              <Card key={api.name} className="overflow-hidden">
                <CardHeader className="bg-blue-500/5">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-3">
                      <div className="p-2 bg-blue-500/10 rounded-lg">
                        <api.icon className="h-5 w-5 text-blue-500" />
                      </div>
                      <div>
                        <CardTitle className="text-lg">{api.name}</CardTitle>
                        <CardDescription>{api.description}</CardDescription>
                      </div>
                    </div>
                    <Badge variant="secondary" className="bg-blue-500/10 text-blue-600 dark:text-blue-400">
                      {api.category}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="pt-6 space-y-6">
                  <div>
                    <h4 className="font-medium mb-3 flex items-center gap-2">
                      <Server className="h-4 w-4" />
                      Common Endpoints
                    </h4>
                    <div className="grid gap-2">
                      {api.endpoints.map((endpoint, idx) => (
                        <div key={idx} className="flex items-start gap-3 p-3 bg-muted/50 rounded-lg">
                          <Badge variant="outline" className="shrink-0 font-mono text-xs">
                            {endpoint.method.split(' ')[0]}
                          </Badge>
                          <div className="flex-1 min-w-0">
                            <p className="font-medium text-sm">{endpoint.description}</p>
                            <code className="text-xs text-muted-foreground break-all">{endpoint.example}</code>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <h4 className="font-medium flex items-center gap-2">
                        <Code2 className="h-4 w-4" />
                        Code Example
                      </h4>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => copyToClipboard(
                          codeLanguage === "javascript" ? api.codeExample : api.pythonExample,
                          `${api.name} ${codeLanguage} code copied`
                        )}
                        data-testid={`button-copy-${api.name.toLowerCase().replace(/\s+/g, '-')}`}
                      >
                        <Copy className="h-4 w-4 mr-1" />
                        Copy
                      </Button>
                    </div>
                    <ScrollArea className="h-64 rounded-lg border bg-muted/30">
                      <pre className="p-4 text-sm font-mono whitespace-pre-wrap">
                        {codeLanguage === "javascript" ? api.codeExample : api.pythonExample}
                      </pre>
                    </ScrollArea>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Lock className="h-5 w-5" />
                Qlik Authentication Methods
              </CardTitle>
              <CardDescription>
                Choose the appropriate authentication method based on your integration requirements.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Accordion type="single" collapsible className="w-full">
                {qlikAuthMethods.map((auth, idx) => (
                  <AccordionItem key={auth.name} value={`auth-${idx}`}>
                    <AccordionTrigger 
                      className="hover:no-underline"
                      data-testid={`accordion-${auth.name.toLowerCase().replace(/\s+/g, '-')}`}
                    >
                      <div className="flex items-center gap-3">
                        <div className="p-1.5 bg-blue-500/10 rounded">
                          <auth.icon className="h-4 w-4 text-blue-500" />
                        </div>
                        <div className="text-left">
                          <p className="font-medium">{auth.name}</p>
                          <p className="text-sm text-muted-foreground font-normal">{auth.description}</p>
                        </div>
                      </div>
                    </AccordionTrigger>
                    <AccordionContent className="pt-4">
                      <div className="space-y-4">
                        <ul className="space-y-2">
                          {auth.details.map((detail, i) => (
                            <li key={i} className="flex items-start gap-2">
                              <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                              <span className="text-sm">{detail}</span>
                            </li>
                          ))}
                        </ul>
                        <div className="relative">
                          <pre className="p-4 bg-muted/50 rounded-lg text-sm font-mono overflow-x-auto">
                            {auth.example}
                          </pre>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="absolute top-2 right-2"
                            onClick={() => copyToClipboard(auth.example, `${auth.name} example copied`)}
                            data-testid={`button-copy-auth-${idx}`}
                          >
                            <Copy className="h-3 w-3" />
                          </Button>
                        </div>
                      </div>
                    </AccordionContent>
                  </AccordionItem>
                ))}
              </Accordion>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <BookOpen className="h-5 w-5" />
                Official Documentation
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid gap-2 sm:grid-cols-2">
                {documentationLinks.qlik.map((link) => (
                  <a
                    key={link.name}
                    href={link.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-2 p-3 rounded-lg border hover-elevate transition-colors"
                    data-testid={`link-${link.name.toLowerCase().replace(/\s+/g, '-')}`}
                  >
                    <ExternalLink className="h-4 w-4 text-blue-500" />
                    <span className="text-sm font-medium">{link.name}</span>
                  </a>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="powerbi" className="space-y-6">
          <Card className="bg-orange-500/10 border-orange-500/20">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-orange-600 dark:text-orange-400">
                <Globe className="h-5 w-5" />
                Power BI API Documentation
              </CardTitle>
              <CardDescription>
                Integrate with Power BI REST API for workspace management, embedding, real-time data push, and administrative operations.
              </CardDescription>
            </CardHeader>
          </Card>

          <div className="flex items-center gap-4 mb-4">
            <span className="text-sm font-medium">Code Examples:</span>
            <div className="flex gap-2">
              <Button
                variant={codeLanguage === "javascript" ? "default" : "outline"}
                size="sm"
                onClick={() => setCodeLanguage("javascript")}
                data-testid="button-powerbi-javascript"
              >
                <Terminal className="h-4 w-4 mr-1" />
                JavaScript
              </Button>
              <Button
                variant={codeLanguage === "python" ? "default" : "outline"}
                size="sm"
                onClick={() => setCodeLanguage("python")}
                data-testid="button-powerbi-python"
              >
                <FileCode className="h-4 w-4 mr-1" />
                Python
              </Button>
            </div>
          </div>

          <div className="grid gap-6">
            {powerBiApis.map((api) => (
              <Card key={api.name} className="overflow-hidden">
                <CardHeader className="bg-orange-500/5">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-3">
                      <div className="p-2 bg-orange-500/10 rounded-lg">
                        <api.icon className="h-5 w-5 text-orange-500" />
                      </div>
                      <div>
                        <CardTitle className="text-lg">{api.name}</CardTitle>
                        <CardDescription>{api.description}</CardDescription>
                      </div>
                    </div>
                    <Badge variant="secondary" className="bg-orange-500/10 text-orange-600 dark:text-orange-400">
                      {api.category}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="pt-6 space-y-6">
                  <div>
                    <h4 className="font-medium mb-3 flex items-center gap-2">
                      <Server className="h-4 w-4" />
                      Common Endpoints
                    </h4>
                    <div className="grid gap-2">
                      {api.endpoints.map((endpoint, idx) => (
                        <div key={idx} className="flex items-start gap-3 p-3 bg-muted/50 rounded-lg">
                          <Badge variant="outline" className="shrink-0 font-mono text-xs">
                            {endpoint.method.split(' ')[0]}
                          </Badge>
                          <div className="flex-1 min-w-0">
                            <p className="font-medium text-sm">{endpoint.description}</p>
                            <code className="text-xs text-muted-foreground break-all">{endpoint.example}</code>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <h4 className="font-medium flex items-center gap-2">
                        <Code2 className="h-4 w-4" />
                        Code Example
                      </h4>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => copyToClipboard(
                          codeLanguage === "javascript" ? api.codeExample : api.pythonExample,
                          `${api.name} ${codeLanguage} code copied`
                        )}
                        data-testid={`button-copy-${api.name.toLowerCase().replace(/\s+/g, '-')}`}
                      >
                        <Copy className="h-4 w-4 mr-1" />
                        Copy
                      </Button>
                    </div>
                    <ScrollArea className="h-72 rounded-lg border bg-muted/30">
                      <pre className="p-4 text-sm font-mono whitespace-pre-wrap">
                        {codeLanguage === "javascript" ? api.codeExample : api.pythonExample}
                      </pre>
                    </ScrollArea>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Key className="h-5 w-5 text-orange-500" />
                  {powerBiAuth.oauth2.title}
                </CardTitle>
                <CardDescription>{powerBiAuth.oauth2.description}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <ol className="space-y-2">
                  {powerBiAuth.oauth2.steps.map((step, idx) => (
                    <li key={idx} className="flex items-start gap-3">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-orange-500/10 text-orange-500 text-xs font-medium">
                        {idx + 1}
                      </span>
                      <span className="text-sm">{step}</span>
                    </li>
                  ))}
                </ol>
                <div className="relative">
                  <ScrollArea className="h-48 rounded-lg border bg-muted/30">
                    <pre className="p-4 text-sm font-mono whitespace-pre-wrap">
                      {powerBiAuth.oauth2.codeExample}
                    </pre>
                  </ScrollArea>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="absolute top-2 right-2"
                    onClick={() => copyToClipboard(powerBiAuth.oauth2.codeExample, "OAuth2 code copied")}
                    data-testid="button-copy-oauth2"
                  >
                    <Copy className="h-3 w-3" />
                  </Button>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Shield className="h-5 w-5 text-orange-500" />
                  {powerBiAuth.servicePrincipal.title}
                </CardTitle>
                <CardDescription>{powerBiAuth.servicePrincipal.description}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <ol className="space-y-2">
                  {powerBiAuth.servicePrincipal.steps.map((step, idx) => (
                    <li key={idx} className="flex items-start gap-3">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-orange-500/10 text-orange-500 text-xs font-medium">
                        {idx + 1}
                      </span>
                      <span className="text-sm">{step}</span>
                    </li>
                  ))}
                </ol>
                <div className="relative">
                  <ScrollArea className="h-48 rounded-lg border bg-muted/30">
                    <pre className="p-4 text-sm font-mono whitespace-pre-wrap">
                      {powerBiAuth.servicePrincipal.codeExample}
                    </pre>
                  </ScrollArea>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="absolute top-2 right-2"
                    onClick={() => copyToClipboard(powerBiAuth.servicePrincipal.codeExample, "Service principal code copied")}
                    data-testid="button-copy-service-principal"
                  >
                    <Copy className="h-3 w-3" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <BookOpen className="h-5 w-5" />
                Official Documentation
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid gap-2 sm:grid-cols-2">
                {documentationLinks.powerbi.map((link) => (
                  <a
                    key={link.name}
                    href={link.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-2 p-3 rounded-lg border hover-elevate transition-colors"
                    data-testid={`link-${link.name.toLowerCase().replace(/\s+/g, '-')}`}
                  >
                    <ExternalLink className="h-4 w-4 text-orange-500" />
                    <span className="text-sm font-medium">{link.name}</span>
                  </a>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <Card className="mt-8">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Play className="h-5 w-5" />
            Interactive API Tester
          </CardTitle>
          <CardDescription>
            Test API endpoints directly from this interface
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex items-center gap-4 p-6 bg-muted/50 rounded-lg border-2 border-dashed">
            <Info className="h-8 w-8 text-muted-foreground" />
            <div>
              <p className="font-medium">API Testing Environment</p>
              <p className="text-sm text-muted-foreground">
                The interactive API tester allows you to make live requests to Qlik and Power BI APIs. 
                Configure your authentication credentials in the Settings page, then use this tool to:
              </p>
              <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="h-3 w-3 text-green-500" />
                  Test API endpoints with custom parameters
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="h-3 w-3 text-green-500" />
                  View raw request and response data
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="h-3 w-3 text-green-500" />
                  Generate code snippets from successful requests
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="h-3 w-3 text-green-500" />
                  Save and share request collections
                </li>
              </ul>
            </div>
          </div>
          <div className="mt-4 flex gap-2">
            <Button variant="outline" data-testid="button-configure-credentials">
              <Key className="h-4 w-4 mr-2" />
              Configure Credentials
            </Button>
            <Button data-testid="button-open-tester" disabled>
              <Play className="h-4 w-4 mr-2" />
              Open API Tester
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
