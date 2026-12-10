export interface DataSourceEntry {
  id: string;
  name: string;
  type: string;
  connectionString: string;
  credentialType: string;
  privacyLevel: string;
  username?: string;
  password?: string;
}

export interface MonitoringConfig {
  alertOnFailure: boolean;
  alertOnSlowRefresh: boolean;
  slowRefreshThresholdMinutes: number;
  alertOnHighMemory: boolean;
  highMemoryThresholdPercent: number;
  alertOnOffline: boolean;
  emailRecipients: string;
  webhookUrl: string;
  logRetentionDays: number;
  performanceBaseline: boolean;
}

export interface GatewayConfig {
  gatewayType: "standard" | "personal" | null;
  gatewayName: string;
  description: string;
  dataSources: DataSourceEntry[];
  haEnabled: boolean;
  clusterName: string;
  clusterMembers: number;
  clusterRegion: string;
  loadBalancing: "round-robin" | "least-connections" | "failover";
  securityProtocol: "kerberos" | "saml" | "oauth" | "none";
  kerberosRealm?: string;
  samlIdp?: string;
  oauthTenantId?: string;
  refreshSchedule: "hourly" | "daily" | "weekly" | "custom";
  offPeakHoursStart: string;
  offPeakHoursEnd: string;
  staggeredRefresh: boolean;
  staggerIntervalMinutes: number;
  customCron?: string;
  refreshTimeout: number;
  memoryLimit: number;
  concurrentRequests: number;
  monitoring: MonitoringConfig;
}
