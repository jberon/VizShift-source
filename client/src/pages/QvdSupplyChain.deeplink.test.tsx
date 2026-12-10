/**
 * Task #405 — supply-chain links carry the registry tab deep link.
 *
 * Queue "Map" buttons and per-file "Map in registry" buttons must open the
 * registry on the Suggestions tab (with ?file= for row highlighting) when a
 * pending suggestion exists for the file, and on the Mappings tab otherwise.
 *
 * Task #409 — mapped-file counterpart: "View mapping" buttons carry
 * ?entry=<registryEntry.id> so the Mappings tab highlights and scrolls to
 * the covering row (the server's own lookup pick), instead of dumping the
 * admin at the top of the table.
 */
import { vi, describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { createElement } from "react";

vi.mock("wouter", () => ({
  Link: ({ children, ...props }: any) => {
    const { href, to, ...rest } = props;
    return createElement("a", { ...rest, href: href || to || "#" }, children);
  },
  useLocation: () => ["/qvd-supply-chain", vi.fn()],
}));

vi.mock("@/components/SampleDataBadge", () => ({
  SampleDataBadge: () => null,
}));

const SUPPLY_FIXTURE = vi.hoisted(() => ({
  coverage: {
    qvdTables: 4,
    realTables: 1,
    placeholderTables: 3,
    manualReviewTables: 0,
    coveragePct: 25,
    distinctFiles: 3,
    mappedFiles: 1,
    snapshotFiles: 0,
    placeholderFiles: 2,
    filesWithPlaceholders: 2,
  },
  queue: [
    {
      basename: "Sales_2024.qvd",
      basenameLower: "sales_2024.qvd",
      outcome: "placeholder",
      placeholderTables: 2,
      placeholderJobs: 1,
      requeueEligibleJobs: 1,
      consumerJobs: 1,
      pendingSuggestion: {
        id: "sug-1",
        filenamePattern: "Sales_*.qvd",
        upstreamKind: "sql_server",
        confidence: "high",
      },
      producers: [],
      producersOmitted: 0,
    },
    {
      basename: "Ref.qvd",
      basenameLower: "ref.qvd",
      outcome: "placeholder",
      placeholderTables: 1,
      placeholderJobs: 1,
      requeueEligibleJobs: 0,
      consumerJobs: 1,
      pendingSuggestion: null,
      producers: [],
      producersOmitted: 0,
    },
  ],
  files: [
    {
      basename: "Sales_2024.qvd",
      basenameLower: "sales_2024.qvd",
      outcome: "placeholder",
      registryEntry: null,
      snapshot: null,
      pendingSuggestion: {
        id: "sug-1",
        filenamePattern: "Sales_*.qvd",
        upstreamKind: "sql_server",
        confidence: "high",
      },
      tables: { total: 2, real: 0, placeholder: 2, manualReview: 0 },
      consumerJobs: 1,
      producerJobs: 0,
      placeholderJobs: 1,
      requeueEligibleJobs: 1,
      producers: [],
      producersOmitted: 0,
      consumers: [],
      consumersOmitted: 0,
    },
    {
      basename: "Ref.qvd",
      basenameLower: "ref.qvd",
      outcome: "placeholder",
      registryEntry: null,
      snapshot: null,
      pendingSuggestion: null,
      tables: { total: 1, real: 0, placeholder: 1, manualReview: 0 },
      consumerJobs: 1,
      producerJobs: 0,
      placeholderJobs: 1,
      requeueEligibleJobs: 0,
      producers: [],
      producersOmitted: 0,
      consumers: [],
      consumersOmitted: 0,
    },
    {
      basename: "Mapped.qvd",
      basenameLower: "mapped.qvd",
      outcome: "mapped",
      registryEntry: { id: "reg-1", filenamePattern: "Mapped.qvd", upstreamKind: "postgres" },
      snapshot: null,
      pendingSuggestion: null,
      tables: { total: 1, real: 1, placeholder: 0, manualReview: 0 },
      consumerJobs: 1,
      producerJobs: 0,
      placeholderJobs: 0,
      requeueEligibleJobs: 0,
      producers: [],
      producersOmitted: 0,
      consumers: [],
      consumersOmitted: 0,
    },
  ],
  total: 3,
  limit: 25,
  offset: 0,
  filters: { file: null, pattern: null },
}));

vi.mock("@tanstack/react-query", () => {
  const stable = { data: SUPPLY_FIXTURE, isLoading: false, isError: false, error: null, refetch: vi.fn() };
  return {
    useQuery: () => stable,
    useMutation: () => ({ mutate: vi.fn(), isPending: false }),
    useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  };
});

import QvdSupplyChain, { registryHref, mappingHref } from "./QvdSupplyChain";

describe("registryHref", () => {
  it("targets the Suggestions tab (with ?file=) when a suggestion is pending", () => {
    expect(
      registryHref("Sales_2024.qvd", {
        id: "s1",
        filenamePattern: "Sales_*.qvd",
        upstreamKind: "sql_server",
        confidence: "high",
      }),
    ).toBe("/admin/qvd-registry?tab=suggestions&file=Sales_2024.qvd");
  });

  it("targets the Mappings tab with ?create= (guided create prefill) when no suggestion is pending", () => {
    // Task #415: the registry opens its guided create dialog with this
    // basename as the filename pattern — never re-typed by the admin.
    expect(registryHref("Ref.qvd", null)).toBe(
      "/admin/qvd-registry?tab=mappings&create=Ref.qvd",
    );
    expect(registryHref("Q1 &2024.qvd", null)).toBe(
      "/admin/qvd-registry?tab=mappings&create=Q1%20%262024.qvd",
    );
  });

  it("URL-encodes the basename", () => {
    expect(
      registryHref("Q1 &2024.qvd", {
        id: "s1",
        filenamePattern: "*",
        upstreamKind: "csv",
        confidence: null,
      }),
    ).toBe("/admin/qvd-registry?tab=suggestions&file=Q1%20%262024.qvd");
  });
});

describe("mappingHref", () => {
  it("targets the Mappings tab with the covering entry id", () => {
    expect(mappingHref("reg-1")).toBe("/admin/qvd-registry?tab=mappings&entry=reg-1");
  });

  it("URL-encodes the entry id", () => {
    expect(mappingHref("a b&c")).toBe("/admin/qvd-registry?tab=mappings&entry=a%20b%26c");
  });
});

describe("QvdSupplyChain registry links", () => {
  it("queue Map buttons deep-link to the right registry tab", () => {
    render(<QvdSupplyChain />);

    expect(screen.getByTestId("link-queue-map-sales_2024.qvd")).toHaveAttribute(
      "href",
      "/admin/qvd-registry?tab=suggestions&file=Sales_2024.qvd",
    );
    expect(screen.getByTestId("link-queue-map-ref.qvd")).toHaveAttribute(
      "href",
      "/admin/qvd-registry?tab=mappings&create=Ref.qvd",
    );
  });

  it("per-file Map/View buttons deep-link to the right registry tab", () => {
    render(<QvdSupplyChain />);

    expect(screen.getByTestId("link-map-sales_2024.qvd")).toHaveAttribute(
      "href",
      "/admin/qvd-registry?tab=suggestions&file=Sales_2024.qvd",
    );
    expect(screen.getByTestId("link-map-ref.qvd")).toHaveAttribute(
      "href",
      "/admin/qvd-registry?tab=mappings&create=Ref.qvd",
    );
    // View mapping carries the covering entry id so the registry can
    // highlight and scroll to that exact row (Task #409).
    expect(screen.getByTestId("link-registry-mapped.qvd")).toHaveAttribute(
      "href",
      "/admin/qvd-registry?tab=mappings&entry=reg-1",
    );
  });
});
