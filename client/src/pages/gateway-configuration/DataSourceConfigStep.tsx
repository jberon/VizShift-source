import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Key,
  Shield,
  Users,
  Lock,
  Globe,
  Wifi,
} from "lucide-react";

export function DataSourceConfigStep() {
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold mb-2" data-testid="heading-datasource-config">Data Source Configuration</h2>
        <p className="text-muted-foreground">
          Configure connection settings and credentials for your data sources
        </p>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <Key className="h-5 w-5 text-primary" />
              Credential Types
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="p-4 rounded-lg border bg-muted/30">
              <h4 className="font-medium flex items-center gap-2 mb-2">
                <Users className="h-4 w-4" /> Windows Authentication
              </h4>
              <p className="text-sm text-muted-foreground">
                Uses Windows credentials passed from the gateway service account.
                Best for SQL Server with integrated security.
              </p>
            </div>
            <div className="p-4 rounded-lg border bg-muted/30">
              <h4 className="font-medium flex items-center gap-2 mb-2">
                <Key className="h-4 w-4" /> Basic Authentication
              </h4>
              <p className="text-sm text-muted-foreground">
                Username and password stored securely in gateway.
                Supports most database types.
              </p>
            </div>
            <div className="p-4 rounded-lg border bg-muted/30">
              <h4 className="font-medium flex items-center gap-2 mb-2">
                <Lock className="h-4 w-4" /> OAuth 2.0
              </h4>
              <p className="text-sm text-muted-foreground">
                Token-based authentication for cloud services and APIs.
                Supports automatic token refresh.
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <Shield className="h-5 w-5 text-primary" />
              Privacy Levels
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="p-4 rounded-lg border border-primary/30 bg-primary/5">
              <h4 className="font-medium flex items-center gap-2 mb-2">
                <Globe className="h-4 w-4 text-primary" /> Organizational
              </h4>
              <p className="text-sm text-muted-foreground">
                Data can be combined with other organizational data sources.
                Recommended for internal enterprise data.
              </p>
            </div>
            <div className="p-4 rounded-lg border bg-muted/30">
              <h4 className="font-medium flex items-center gap-2 mb-2">
                <Lock className="h-4 w-4" /> Private
              </h4>
              <p className="text-sm text-muted-foreground">
                Data is isolated from other data sources.
                Use for sensitive or personal data.
              </p>
            </div>
            <div className="p-4 rounded-lg border bg-muted/30">
              <h4 className="font-medium flex items-center gap-2 mb-2">
                <Wifi className="h-4 w-4" /> Public
              </h4>
              <p className="text-sm text-muted-foreground">
                Data can be combined with any data source.
                Use for publicly available data only.
              </p>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Connection String Examples</CardTitle>
        </CardHeader>
        <CardContent>
          <Tabs defaultValue="sqlserver">
            <TabsList>
              <TabsTrigger value="sqlserver" data-testid="tab-sqlserver">SQL Server</TabsTrigger>
              <TabsTrigger value="oracle" data-testid="tab-oracle">Oracle</TabsTrigger>
              <TabsTrigger value="postgresql" data-testid="tab-postgresql">PostgreSQL</TabsTrigger>
            </TabsList>
            <TabsContent value="sqlserver" className="mt-4">
              <div className="p-4 rounded-lg bg-muted font-mono text-sm">
                Server=myServerAddress;Database=myDataBase;User Id=myUsername;Password=myPassword;
              </div>
              <p className="mt-2 text-sm text-muted-foreground">
                For Windows Authentication, use: <code>Integrated Security=True</code>
              </p>
            </TabsContent>
            <TabsContent value="oracle" className="mt-4">
              <div className="p-4 rounded-lg bg-muted font-mono text-sm">
                Data Source=myOracleDB;User Id=myUsername;Password=myPassword;
              </div>
            </TabsContent>
            <TabsContent value="postgresql" className="mt-4">
              <div className="p-4 rounded-lg bg-muted font-mono text-sm">
                Host=myserver;Database=mydatabase;Username=myuser;Password=mypassword;
              </div>
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>
    </div>
  );
}
