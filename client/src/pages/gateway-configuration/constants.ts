import {
  CheckCircle,
  Database,
  Layers,
  Network,
  Clock,
  Monitor,
  Download,
  HardDrive,
  Globe,
} from "lucide-react";

export const WIZARD_STEPS = [
  { id: 1, title: "Requirements Check", icon: CheckCircle, description: "Verify prerequisites" },
  { id: 2, title: "Data Source Inventory", icon: Database, description: "List data sources" },
  { id: 3, title: "Cluster Planning", icon: Layers, description: "Single vs cluster" },
  { id: 4, title: "Data Source Config", icon: Network, description: "Connection details" },
  { id: 5, title: "Refresh Schedule", icon: Clock, description: "Plan refreshes" },
  { id: 6, title: "Monitoring Setup", icon: Monitor, description: "Alerts & thresholds" },
  { id: 7, title: "Review & Export", icon: Download, description: "Export config" },
];

export const DATA_SOURCE_TYPES = [
  { 
    value: "sql_server", 
    label: "SQL Server", 
    connector: "SQL Server connector", 
    icon: Database,
    gatewayCompatibility: "Full support - Standard & Personal gateways",
    configRequirements: ["SQL Server Native Client", "TCP/IP enabled", "Port 1433 open"],
    connectionTemplate: "Server=<server>;Database=<database>;",
    authOptions: ["Windows Authentication", "SQL Server Authentication", "Azure AD"]
  },
  { 
    value: "oracle", 
    label: "Oracle", 
    connector: "Oracle connector", 
    icon: Database,
    gatewayCompatibility: "Full support - Standard gateway only",
    configRequirements: ["Oracle Client 12.x+", "TNS configuration", "Port 1521 open"],
    connectionTemplate: "Data Source=<tns_name>;User Id=<user>;Password=<password>;",
    authOptions: ["Oracle Authentication", "Windows Authentication (NTLM)"]
  },
  { 
    value: "postgresql", 
    label: "PostgreSQL", 
    connector: "PostgreSQL connector", 
    icon: Database,
    gatewayCompatibility: "Full support - Standard & Personal gateways",
    configRequirements: ["PostgreSQL ODBC driver", "SSL certificates if required", "Port 5432 open"],
    connectionTemplate: "Server=<server>;Port=5432;Database=<database>;",
    authOptions: ["PostgreSQL Authentication", "SSL Client Certificate"]
  },
  { 
    value: "excel", 
    label: "Excel Files", 
    connector: "Excel/File connector", 
    icon: HardDrive,
    gatewayCompatibility: "Full support - Standard & Personal gateways",
    configRequirements: ["File path accessible from gateway", "Excel ACE provider installed"],
    connectionTemplate: "Provider=Microsoft.ACE.OLEDB.12.0;Data Source=<filepath>;Extended Properties='Excel 12.0';",
    authOptions: ["Windows File System Permissions", "Network Share Credentials"]
  },
  { 
    value: "sharepoint", 
    label: "SharePoint", 
    connector: "SharePoint connector", 
    icon: Globe,
    gatewayCompatibility: "Full support - Standard gateway recommended",
    configRequirements: ["SharePoint Online/On-premises URL", "App registration for OAuth"],
    connectionTemplate: "https://<tenant>.sharepoint.com/sites/<site>",
    authOptions: ["OAuth 2.0", "Azure AD", "Windows Authentication (On-prem)"]
  },
  { 
    value: "mysql", 
    label: "MySQL", 
    connector: "MySQL connector", 
    icon: Database,
    gatewayCompatibility: "Full support - Standard gateway only",
    configRequirements: ["MySQL Connector/NET", "Port 3306 open"],
    connectionTemplate: "Server=<server>;Database=<database>;Uid=<user>;Pwd=<password>;",
    authOptions: ["MySQL Authentication", "SSL/TLS"]
  },
  { 
    value: "rest_api", 
    label: "REST API", 
    connector: "Web connector", 
    icon: Globe,
    gatewayCompatibility: "Limited - depends on API location",
    configRequirements: ["API endpoint URL", "Authentication tokens", "HTTPS connectivity"],
    connectionTemplate: "https://<api-host>/api/<endpoint>",
    authOptions: ["API Key", "OAuth 2.0", "Basic Authentication"]
  },
  { 
    value: "file_share", 
    label: "File Share", 
    connector: "File connector", 
    icon: HardDrive,
    gatewayCompatibility: "Full support - Standard & Personal gateways",
    configRequirements: ["UNC path accessible", "Gateway service account permissions"],
    connectionTemplate: "\\\\<server>\\<share>\\<folder>",
    authOptions: ["Windows File System Permissions", "Domain Credentials"]
  },
];

export const CONFIGURATION_TEMPLATES = [
  {
    id: "enterprise-ha",
    name: "Enterprise HA Setup",
    description: "High availability cluster with 3 nodes and Kerberos authentication",
    config: {
      gatewayType: "standard" as const,
      haEnabled: true,
      clusterMembers: 3,
      loadBalancing: "round-robin" as const,
      securityProtocol: "kerberos" as const,
      refreshTimeout: 120,
      memoryLimit: 8192,
      concurrentRequests: 30,
    },
  },
  {
    id: "small-business",
    name: "Small Business",
    description: "Single gateway with basic authentication for small teams",
    config: {
      gatewayType: "standard" as const,
      haEnabled: false,
      clusterMembers: 1,
      loadBalancing: "failover" as const,
      securityProtocol: "none" as const,
      refreshTimeout: 60,
      memoryLimit: 4096,
      concurrentRequests: 10,
    },
  },
  {
    id: "development",
    name: "Development/Testing",
    description: "Personal gateway for development and testing purposes",
    config: {
      gatewayType: "personal" as const,
      haEnabled: false,
      clusterMembers: 1,
      loadBalancing: "failover" as const,
      securityProtocol: "none" as const,
      refreshTimeout: 30,
      memoryLimit: 2048,
      concurrentRequests: 5,
    },
  },
];

export const TROUBLESHOOTING_GUIDE = [
  {
    error: "Gateway offline or unreachable",
    causes: [
      "Gateway service not running",
      "Firewall blocking outbound connections",
      "Proxy configuration issues",
      "SSL certificate problems",
    ],
    solutions: [
      "Restart the gateway service from Windows Services",
      "Open port 443 for outbound HTTPS traffic",
      "Configure proxy settings in gateway configuration",
      "Ensure valid SSL certificates are installed",
    ],
  },
  {
    error: "Data source connection failed",
    causes: [
      "Invalid credentials",
      "Database server not accessible",
      "Connection string syntax error",
      "Driver not installed",
    ],
    solutions: [
      "Verify username and password in gateway admin",
      "Test connectivity using SQL Server Management Studio",
      "Review connection string format for your database type",
      "Install appropriate ODBC/OLEDB drivers",
    ],
  },
  {
    error: "Refresh timeout exceeded",
    causes: [
      "Query taking too long",
      "Large data volume",
      "Network latency",
      "Insufficient gateway resources",
    ],
    solutions: [
      "Optimize queries and add indexes",
      "Implement incremental refresh",
      "Increase timeout value in gateway settings",
      "Add more memory or CPU to gateway server",
    ],
  },
  {
    error: "Memory pressure on gateway",
    causes: [
      "Too many concurrent refreshes",
      "Large datasets being processed",
      "Memory leaks in custom connectors",
      "Insufficient RAM allocation",
    ],
    solutions: [
      "Stagger refresh schedules",
      "Increase memory limit in gateway config",
      "Upgrade gateway server hardware",
      "Enable gateway clustering for load distribution",
    ],
  },
];

export const PREREQUISITES = {
  standard: [
    { item: "Windows Server 2016 or later", required: true },
    { item: ".NET Framework 4.7.2 or later", required: true },
    { item: "Outbound HTTPS (port 443) connectivity", required: true },
    { item: "Power BI service admin access", required: true },
    { item: "Minimum 8 GB RAM recommended", required: false },
    { item: "4+ CPU cores for production workloads", required: false },
    { item: "SSD storage for optimal performance", required: false },
    { item: "Domain-joined server for Kerberos SSO", required: false },
  ],
  personal: [
    { item: "Windows 10 or Windows 11", required: true },
    { item: ".NET Framework 4.7.2 or later", required: true },
    { item: "Power BI Pro or Premium Per User license", required: true },
    { item: "Outbound HTTPS connectivity", required: true },
    { item: "Computer must remain running for refreshes", required: true },
    { item: "Minimum 4 GB RAM", required: false },
  ],
};
