import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";

import { PROJECT_ID, PLAN_JOB_FIXTURE } from "../../test/msw/fixtures";
import { BASE } from "../../test/msw/handlers";
import { server } from "../../test/msw/server";
import { useCreatePlanningJob } from "./usePlanning";

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("useCreatePlanningJob", () => {
  it("为每次主动提交的系列规划请求生成新的幂等键", async () => {
    const idempotencyKeys: string[] = [];
    server.use(http.post(`${BASE}/projects/:projectId/planning-jobs`, ({ request }) => {
      idempotencyKeys.push(request.headers.get("Idempotency-Key") ?? "");
      return HttpResponse.json(PLAN_JOB_FIXTURE, { status: 202 });
    }));
    const { result } = renderHook(() => useCreatePlanningJob(PROJECT_ID), { wrapper });
    const input = {
      userInstruction: "生成完整服装套图",
      referenceSeries: {
        sources: [],
        evidence: [],
        autoGenerate: true,
        genericModel: false,
        family: "APPAREL" as const,
        shotIds: ["front"],
      },
    };

    await result.current.mutateAsync(input);
    await result.current.mutateAsync(input);

    expect(idempotencyKeys).toHaveLength(2);
    expect(idempotencyKeys[0]).toMatch(/^[\da-f-]{36}$/i);
    expect(idempotencyKeys[1]).toMatch(/^[\da-f-]{36}$/i);
    expect(idempotencyKeys[1]).not.toBe(idempotencyKeys[0]);
  });
});
