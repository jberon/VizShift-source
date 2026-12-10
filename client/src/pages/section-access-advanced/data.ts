import type { EdgeCasePattern, TestCase } from "./types";

export const edgeCasePatterns: EdgeCasePattern[] = [
  {
    id: "1",
    name: "Inline Security Table with Calculated User Groups",
    category: "inline-security",
    complexity: 4,
    qlikCode: `Section Access;
LOAD * INLINE [
  ACCESS, USERID, REGION, FACILITY
  USER, =Upper(DOMAIN & '\\' & UserName()), *, *
  USER, ADMIN@HOSPITAL.COM, *, *
  USER, *, $(vRegionFilter), $(vFacilityFilter)
];
Section Application;`,
    powerBiRls: `-- Security Role: Regional Access
[Region] = LOOKUPVALUE(
    SecurityTable[Region],
    SecurityTable[UserEmail],
    USERPRINCIPALNAME()
) || LOOKUPVALUE(
    SecurityTable[Region],
    SecurityTable[UserEmail],
    USERPRINCIPALNAME()
) = "*"

-- Dynamic security table in Power Query:
let
    Source = Table.FromRows({
        {"admin@hospital.com", "*", "*"},
        {"nurse@hospital.com", "Northeast", "Facility_A"}
    }, {"UserEmail", "Region", "Facility"})
in Source`,
    description: "Uses inline security table with calculated user identification and wildcard access patterns for healthcare facility access control.",
    pitfalls: [
      "Variables in inline load may not resolve correctly at load time",
      "Case sensitivity issues with USERID matching",
      "Wildcard (*) requires special handling in DAX",
      "Domain prefix handling differs between Qlik and Azure AD"
    ],
    useCase: "Healthcare organization with regional hospital access control"
  },
  {
    id: "2",
    name: "Multi-Level Field and Row Reduction",
    category: "multi-level",
    complexity: 5,
    qlikCode: `Section Access;
LOAD * INLINE [
  ACCESS, USERID, REDUCTION, OMIT
  USER, DOCTOR@CLINIC.COM, PATIENT_ID, FINANCIAL_DATA
  USER, NURSE@CLINIC.COM, PATIENT_ID, DIAGNOSIS_NOTES;FINANCIAL_DATA
  USER, BILLING@CLINIC.COM, PATIENT_ID, DIAGNOSIS_NOTES
  ADMIN, ADMIN@CLINIC.COM, , 
];

Section Application;
LOAD 
  PATIENT_ID,
  PATIENT_NAME,
  DIAGNOSIS_NOTES,
  FINANCIAL_DATA,
  TREATMENT_PLAN
FROM PatientData.qvd;`,
    powerBiRls: `-- Role: Doctor Access
-- Table: PatientAccess
[PatientID] IN 
    SELECTCOLUMNS(
        FILTER(SecurityMapping, 
            SecurityMapping[UserEmail] = USERPRINCIPALNAME()
        ),
        "PatientID", [AssignedPatientID]
    )

-- For column-level security, implement separate tables:
-- Create "DiagnosisView" hiding FINANCIAL_DATA
-- Create "BillingView" hiding DIAGNOSIS_NOTES
-- Use Power BI column-level security or separate semantic models`,
    description: "Combines row-level reduction (PATIENT_ID) with column-level OMIT to create multi-dimensional security for clinical data.",
    pitfalls: [
      "Power BI lacks native column-level security in RLS",
      "Requires separate tables or views for column restriction",
      "OMIT with multiple fields needs semicolon parsing",
      "Performance impact with large patient datasets",
      "Consider using separate semantic models for different user types"
    ],
    useCase: "Clinical system with role-based access to patient records"
  },
  {
    id: "3",
    name: "Combined OMIT and REDUCTION with Hierarchy",
    category: "omit-reduction",
    complexity: 4,
    qlikCode: `Section Access;
SecurityMap:
LOAD
  'USER' as ACCESS,
  Upper(EMAIL) as USERID,
  DEPARTMENT as REDUCTION,
  If(ROLE='ANALYST', 'SALARY;SSN', 
     If(ROLE='MANAGER', 'SSN', '')) as OMIT
FROM SecurityConfig.xlsx;

Section Application;
LOAD * FROM EmployeeData.qvd;`,
    powerBiRls: `-- Create separate security dimension table
-- SecurityDim with UserEmail, Department, RestrictedColumns

-- Role: Department Analyst
[DepartmentKey] IN 
    VALUES(SecurityDim[DepartmentKey])
&& 
NOT(CONTAINSSTRING(
    LOOKUPVALUE(SecurityDim[RestrictedColumns], 
                SecurityDim[UserEmail], 
                USERPRINCIPALNAME()),
    "SALARY"
))

-- Note: Column restriction requires:
-- 1. Hiding columns in separate table versions
-- 2. Using calculation groups with security context
-- 3. Field-level security via Azure Purview integration`,
    description: "Dynamically builds OMIT field list based on user role while also applying department-level row reduction for HR data.",
    pitfalls: [
      "Conditional OMIT requires Excel/database security config",
      "Field list in OMIT is semicolon-delimited",
      "Power BI needs workarounds for field-level restrictions",
      "Consider sensitivity labels for column-level protection"
    ],
    useCase: "HR system with tiered access to employee compensation data"
  },
  {
    id: "4",
    name: "Dynamic User/Group Resolution via Directory",
    category: "dynamic-resolution",
    complexity: 5,
    qlikCode: `Section Access;
SecurityAccess:
LOAD
  ACCESS,
  NTNAME as USERID,
  GROUP as NTDOMAINSID,
  REGION,
  COST_CENTER
FROM lib://Security/ADGroupMapping.qvd
WHERE 
  GROUP IN (
    SELECT DISTINCT GROUP_DN 
    FROM lib://LDAP/ActiveDirectoryGroups
    WHERE MEMBER_DN = '$(vCurrentUserDN)'
  );

Section Application;
LOAD * FROM SalesData.qvd;`,
    powerBiRls: `-- Leverage Azure AD group membership directly
-- Create security table synced from Azure AD

-- Security Table (Power Query from Azure AD Graph API):
let
    Source = AzureActiveDirectory.Users(),
    ExpandedGroups = Table.ExpandListColumn(Source, "Groups"),
    SecurityMapping = Table.SelectColumns(ExpandedGroups, 
        {"UserPrincipalName", "GroupDisplayName", "Department"})
in SecurityMapping

-- Role: Regional Sales Access
VAR CurrentUserGroups = 
    SELECTCOLUMNS(
        FILTER(SecurityGroups, 
            SecurityGroups[UserPrincipalName] = USERPRINCIPALNAME()),
        "Group", [GroupDisplayName]
    )
RETURN
[Region] IN SELECTCOLUMNS(
    FILTER(RegionGroupMapping, 
        RegionGroupMapping[ADGroup] IN CurrentUserGroups),
    "Region", [RegionCode]
)`,
    description: "Resolves user permissions through Active Directory group membership with nested group support for enterprise sales data.",
    pitfalls: [
      "LDAP/AD queries at load time can be slow",
      "Nested group membership complexity",
      "Azure AD Graph API has rate limits",
      "Group membership cache invalidation",
      "Consider Azure AD security groups synced to Power BI"
    ],
    useCase: "Enterprise sales organization with AD-integrated access control"
  },
  {
    id: "5",
    name: "Initial Data Reduction with Aggregation",
    category: "initial-reduction",
    complexity: 3,
    qlikCode: `Section Access;
LOAD * INLINE [
  ACCESS, USERID, REDUCTION, INITIAL
  USER, ANALYST@CORP.COM, REGION, 1
  USER, EXECUTIVE@CORP.COM, , 0
];

Section Application;
// Initial reduction pre-aggregates data
IF '$(INITIAL)' = '1' THEN
  LOAD
    REGION,
    Sum(REVENUE) as REVENUE,
    Count(DISTINCT CUSTOMER_ID) as CUSTOMER_COUNT
  RESIDENT FactSales
  GROUP BY REGION;
ELSE
  LOAD * FROM FactSales.qvd;
ENDIF`,
    powerBiRls: `-- Initial data reduction via aggregation
-- Create pre-aggregated table for restricted users

-- Option 1: Separate aggregated semantic model
-- SalesAggregated model for analysts
-- SalesDetail model for executives

-- Option 2: Composite model with aggregations
-- Use aggregation tables with automatic query routing

-- Role: Analyst (on aggregated table)
[Region] = LOOKUPVALUE(
    UserSecurity[Region],
    UserSecurity[UserEmail],
    USERPRINCIPALNAME()
)

-- Role: Executive (on detail table)
ISBLANK(LOOKUPVALUE(
    UserSecurity[Region],
    UserSecurity[UserEmail],
    USERPRINCIPALNAME()
))`,
    description: "Reduces data to aggregated summaries for certain users while providing full detail to others, optimizing performance for large datasets.",
    pitfalls: [
      "INITIAL reduction logic requires conditional script blocks",
      "Power BI aggregations differ conceptually",
      "Consider separate semantic models for different aggregation levels",
      "User experience may differ between summary and detail views"
    ],
    useCase: "Financial reporting with summary access for analysts vs detail for executives"
  },
  {
    id: "6",
    name: "Wildcard Pattern Matching for Department Hierarchy",
    category: "inline-security",
    complexity: 3,
    qlikCode: `Section Access;
LOAD * INLINE [
  ACCESS, USERID, DEPT_HIERARCHY
  USER, MGR_SALES@CORP.COM, SALES*
  USER, MGR_SALES_EAST@CORP.COM, SALES.EAST*
  USER, ANALYST@CORP.COM, SALES.EAST.RETAIL
  ADMIN, ADMIN@CORP.COM, *
];

Section Application;
LOAD
  DEPT_CODE as DEPT_HIERARCHY,
  *
FROM DeptData.qvd;`,
    powerBiRls: `-- Hierarchical path pattern matching in DAX
VAR UserDeptPattern = 
    LOOKUPVALUE(
        SecurityTable[DeptHierarchy],
        SecurityTable[UserEmail],
        USERPRINCIPALNAME()
    )
VAR PatternLength = LEN(SUBSTITUTE(UserDeptPattern, "*", ""))

RETURN
IF(
    RIGHT(UserDeptPattern, 1) = "*",
    LEFT([DepartmentPath], PatternLength) = 
        LEFT(UserDeptPattern, PatternLength),
    [DepartmentPath] = UserDeptPattern
) || UserDeptPattern = "*"`,
    description: "Uses wildcard patterns to match department hierarchy levels, enabling managers to see all subdepartments.",
    pitfalls: [
      "Qlik wildcard matching is implicit, DAX needs explicit logic",
      "Performance with PATHCONTAINS vs string matching",
      "Ensure consistent hierarchy path formatting",
      "Consider using parent-child DAX functions for hierarchies"
    ],
    useCase: "Corporate department hierarchy with cascading management access"
  },
  {
    id: "7",
    name: "Time-Bounded Access Control",
    category: "dynamic-resolution",
    complexity: 4,
    qlikCode: `Section Access;
LOAD
  ACCESS,
  USERID,
  REGION,
  ACCESS_START_DATE,
  ACCESS_END_DATE
FROM SecuritySchedule.qvd
WHERE 
  Today() >= ACCESS_START_DATE AND
  Today() <= ACCESS_END_DATE;

Section Application;
LOAD * FROM RegionalSales.qvd;`,
    powerBiRls: `-- Time-bounded security in DAX
VAR CurrentDate = TODAY()
VAR UserAccess = 
    FILTER(
        SecuritySchedule,
        SecuritySchedule[UserEmail] = USERPRINCIPALNAME() &&
        SecuritySchedule[AccessStartDate] <= CurrentDate &&
        SecuritySchedule[AccessEndDate] >= CurrentDate
    )

RETURN
[Region] IN SELECTCOLUMNS(UserAccess, "Region", [Region])

-- Note: Requires scheduled refresh to pick up date changes
-- Consider using DirectQuery for real-time validation`,
    description: "Implements time-based access windows for temporary contractors or seasonal access patterns.",
    pitfalls: [
      "Qlik evaluates at reload time, Power BI at query time",
      "Scheduled refresh timing affects access validity",
      "DirectQuery may be needed for real-time time checks",
      "Time zone handling between systems"
    ],
    useCase: "Contractor access with defined project timelines"
  },
  {
    id: "8",
    name: "Multi-Tenant Data Isolation",
    category: "multi-level",
    complexity: 5,
    qlikCode: `Section Access;
LOAD * INLINE [
  ACCESS, USERID, TENANT_ID, FACILITY_ID
  USER, USER1@TENANT_A.COM, TENANT_A, *
  USER, USER2@TENANT_B.COM, TENANT_B, FAC_001
  USER, SUPERADMIN@PLATFORM.COM, *, *
];

Section Application;
TenantData:
LOAD
  TENANT_ID,
  FACILITY_ID,
  PATIENT_DATA
FROM MultiTenantHealthcare.qvd;`,
    powerBiRls: `-- Multi-tenant isolation with cross-filtering
-- Tenant Security Role
VAR UserTenant = 
    LOOKUPVALUE(
        SecurityTable[TenantID],
        SecurityTable[UserEmail],
        USERPRINCIPALNAME()
    )
VAR UserFacility = 
    LOOKUPVALUE(
        SecurityTable[FacilityID],
        SecurityTable[UserEmail],
        USERPRINCIPALNAME()
    )

RETURN
(
    [TenantID] = UserTenant || UserTenant = "*"
) && (
    [FacilityID] = UserFacility || UserFacility = "*"
)

-- Consider: Separate workspaces per tenant for isolation
-- Use Power BI Embedded for complete tenant separation`,
    description: "Healthcare SaaS platform with tenant isolation and facility-level access within each tenant.",
    pitfalls: [
      "Cross-tenant data leakage risk with shared models",
      "Wildcard (*) handling for super admins",
      "Consider workspace-per-tenant for true isolation",
      "Power BI Embedded provides stronger isolation",
      "Audit logging across tenants"
    ],
    useCase: "Multi-tenant healthcare SaaS platform"
  }
];

export const testCases: TestCase[] = [
  {
    id: "1",
    name: "Verify User Cannot See Other Departments",
    description: "Confirm row-level security correctly filters department data",
    category: "Data Isolation",
    steps: [
      "Log in as test user assigned to Department A",
      "Navigate to department report",
      "Verify only Department A data is visible",
      "Attempt to filter for Department B",
      "Confirm no data appears for other departments"
    ],
    expectedResult: "User sees only their assigned department data",
    status: "pending"
  },
  {
    id: "2",
    name: "Wildcard Access Grants Full Visibility",
    description: "Verify admin users with wildcard (*) see all data",
    category: "Admin Access",
    steps: [
      "Log in as admin user with wildcard permissions",
      "Navigate to all regions/departments",
      "Verify complete data set is visible",
      "Check row counts match unfiltered totals"
    ],
    expectedResult: "Admin user sees all data across all dimensions",
    status: "pending"
  },
  {
    id: "3",
    name: "Column Restriction Enforcement",
    description: "Verify OMIT equivalent hides sensitive columns",
    category: "Column Security",
    steps: [
      "Log in as restricted user (e.g., Analyst role)",
      "Navigate to employee or patient data",
      "Verify salary/SSN columns are not visible",
      "Check no DAX calculations expose hidden data",
      "Attempt direct API access to confirm column hiding"
    ],
    expectedResult: "Restricted columns are completely invisible to user",
    status: "pending"
  },
  {
    id: "4",
    name: "Multi-Tenant Data Isolation",
    description: "Ensure no cross-tenant data visibility",
    category: "Data Isolation",
    steps: [
      "Log in as Tenant A user",
      "Capture all visible data identifiers",
      "Log in as Tenant B user",
      "Verify no Tenant A data is visible",
      "Check relationships don't leak data"
    ],
    expectedResult: "Complete isolation between tenant data",
    status: "pending"
  },
  {
    id: "5",
    name: "Time-Bounded Access Expiration",
    description: "Verify access expires at defined end date",
    category: "Time-Based Security",
    steps: [
      "Log in as contractor with active time window",
      "Verify data access is granted",
      "Advance system date past access end date (or wait)",
      "Refresh Power BI report",
      "Confirm access is now denied"
    ],
    expectedResult: "Access is denied after expiration date",
    status: "pending"
  },
  {
    id: "6",
    name: "Hierarchy Pattern Matching",
    description: "Verify department hierarchy wildcards work correctly",
    category: "Hierarchy Security",
    steps: [
      "Log in as regional manager with SALES* pattern",
      "Verify access to SALES.EAST, SALES.WEST, etc.",
      "Verify no access to MARKETING or other departments",
      "Log in as sub-department manager",
      "Verify access limited to their sub-hierarchy"
    ],
    expectedResult: "Hierarchy patterns correctly filter to sub-levels",
    status: "pending"
  },
  {
    id: "7",
    name: "User Impersonation Testing",
    description: "Use View As feature to test different user contexts",
    category: "Impersonation",
    steps: [
      "Open report in Power BI Desktop",
      "Go to Modeling > View as Roles",
      "Select a security role",
      "Enter test user email in DAX filter",
      "Verify data matches expected access level"
    ],
    expectedResult: "Impersonated view shows correct filtered data",
    status: "pending"
  },
  {
    id: "8",
    name: "Aggregation vs Detail Access",
    description: "Verify initial reduction users see only aggregates",
    category: "Aggregation Security",
    steps: [
      "Log in as analyst with aggregated access",
      "Verify only summary metrics are visible",
      "Attempt to drill down to transaction level",
      "Confirm drill-down is blocked or empty",
      "Log in as executive with full access",
      "Verify transaction-level drill-down works"
    ],
    expectedResult: "Aggregated users cannot access detail records",
    status: "pending"
  }
];

export const securityGaps = [
  {
    gap: "DAX measures bypassing RLS",
    description: "Measures using ALL() or REMOVEFILTERS() can expose data outside user context",
    recommendation: "Audit all DAX measures for filter-removing functions",
    severity: "high"
  },
  {
    gap: "Export to Excel exposes all data",
    description: "Users can export underlying data that may not respect RLS in Excel",
    recommendation: "Disable export or use Power BI export restrictions",
    severity: "high"
  },
  {
    gap: "Relationships allowing cross-filtering",
    description: "Bidirectional relationships can leak data through related tables",
    recommendation: "Review all bidirectional relationships for security implications",
    severity: "medium"
  },
  {
    gap: "Calculated columns evaluated before RLS",
    description: "Some calculated columns may contain data visible before RLS filter applies",
    recommendation: "Test all calculated columns in security context",
    severity: "medium"
  },
  {
    gap: "Direct Query with pass-through credentials",
    description: "DirectQuery may use single service account bypassing user context",
    recommendation: "Use single sign-on with DirectQuery where possible",
    severity: "high"
  },
  {
    gap: "Aggregation tables exposing detailed data",
    description: "Aggregations may cache data accessible to all users",
    recommendation: "Apply RLS to aggregation tables as well",
    severity: "medium"
  },
  {
    gap: "Publish to web making data public",
    description: "Publish to web feature ignores all RLS and makes data publicly accessible",
    recommendation: "Disable publish to web for sensitive reports",
    severity: "critical"
  },
  {
    gap: "Guest users in B2B scenarios",
    description: "External guest users may have different UPN format than expected",
    recommendation: "Test RLS with actual B2B guest user accounts",
    severity: "medium"
  }
];

export const categoryColors: Record<EdgeCasePattern["category"], string> = {
  "inline-security": "bg-violet-500/10 text-violet-500 border-violet-500/20",
  "multi-level": "bg-purple-500/10 text-purple-500 border-purple-500/20",
  "omit-reduction": "bg-fuchsia-500/10 text-fuchsia-500 border-fuchsia-500/20",
  "dynamic-resolution": "bg-indigo-500/10 text-indigo-500 border-indigo-500/20",
  "initial-reduction": "bg-pink-500/10 text-pink-500 border-pink-500/20"
};

export const categoryLabels: Record<EdgeCasePattern["category"], string> = {
  "inline-security": "Inline Security",
  "multi-level": "Multi-Level",
  "omit-reduction": "OMIT + Reduction",
  "dynamic-resolution": "Dynamic Resolution",
  "initial-reduction": "Initial Reduction"
};
