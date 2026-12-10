import type { AnalysisResult } from "./types";

export function analyzeSecurityCode(code: string): AnalysisResult {
  const patterns: string[] = [];
  const edgeCases: string[] = [];
  const suggestions: string[] = [];
  let complexity = 1;

  const upperCode = code.toUpperCase();

  if (upperCode.includes("INLINE")) {
    patterns.push("Inline security table");
    complexity += 1;
    suggestions.push("Convert inline table to Power Query security table");
  }
  
  if (upperCode.includes("OMIT")) {
    patterns.push("Column-level OMIT restriction");
    complexity += 2;
    edgeCases.push("Power BI lacks native column-level RLS - consider separate tables or semantic models");
    suggestions.push("Implement field-level security through separate table views");
  }
  
  if (upperCode.includes("REDUCTION")) {
    patterns.push("Row-level REDUCTION field");
    complexity += 1;
    suggestions.push("Map REDUCTION field to RLS filter column");
  }
  
  if (upperCode.includes("INITIAL")) {
    patterns.push("INITIAL data reduction flag");
    complexity += 2;
    edgeCases.push("Initial reduction requires aggregation-based approach in Power BI");
    suggestions.push("Consider separate aggregated semantic model for restricted users");
  }
  
  if (upperCode.includes("NTDOMAINSID") || upperCode.includes("NTNAME")) {
    patterns.push("NT domain/group authentication");
    complexity += 2;
    edgeCases.push("Domain SID resolution differs from Azure AD groups");
    suggestions.push("Map AD groups to Azure AD security groups");
  }
  
  if (code.includes("*") && (upperCode.includes("ACCESS") || upperCode.includes("USER"))) {
    patterns.push("Wildcard (*) access patterns");
    complexity += 1;
    edgeCases.push("Wildcard matching requires explicit DAX handling");
    suggestions.push("Implement OR condition for wildcard matches in DAX");
  }
  
  if (upperCode.includes("$(")) {
    patterns.push("Variable substitution in security rules");
    complexity += 2;
    edgeCases.push("Qlik variables resolve at load time, not query time");
    suggestions.push("Replace with DAX variables or measures for dynamic behavior");
  }
  
  if (upperCode.includes("WHERE") && upperCode.includes("SECTION ACCESS")) {
    patterns.push("Conditional security table loading");
    complexity += 2;
    suggestions.push("Move conditional logic to Power Query or security table");
  }
  
  if (upperCode.includes("LEFT") || upperCode.includes("RIGHT") || upperCode.includes("MID")) {
    patterns.push("String manipulation for user matching");
    complexity += 1;
    suggestions.push("Ensure consistent string formatting in Power Query");
  }
  
  if (upperCode.includes("IF(") || upperCode.includes("MATCH(")) {
    patterns.push("Conditional security logic");
    complexity += 2;
    edgeCases.push("Conditional logic in security may behave differently between platforms");
    suggestions.push("Implement conditional logic in security table, not in filter");
  }

  const rlsApproach = complexity <= 2 
    ? "Standard RLS with single security table and USERPRINCIPALNAME() filter"
    : complexity <= 4
    ? "Multi-table RLS with security dimension and LOOKUPVALUE-based filtering"
    : "Complex RLS requiring separate semantic models, aggregation tables, or workspace isolation";

  return {
    patterns,
    complexity: Math.min(complexity, 5),
    edgeCases,
    suggestions,
    rlsApproach
  };
}
