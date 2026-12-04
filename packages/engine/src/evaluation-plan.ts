import * as z from 'zod/v4';
import {
  EvaluationCheckV6Schema,
  RequestedCheckV6Schema,
  evaluationCheckKey,
  summarizeEvaluationCoverage,
  type EvaluationCheckV6,
  type EvaluationCoverageV6,
  type RequestedCheckV6,
} from './contracts/agent-evidence-v6.js';

export type EvaluationRequest = Omit<RequestedCheckV6, 'required'> & {
  required?: boolean;
};

// A plan is established before capture, independently of detector results.
export class EvaluationPlan {
  private readonly requested: RequestedCheckV6[];
  private readonly expected = new Map<string, RequestedCheckV6>();
  private readonly observed = new Map<string, EvaluationCheckV6>();

  constructor(requests: readonly EvaluationRequest[]) {
    this.requested = z
      .array(RequestedCheckV6Schema)
      .min(1)
      .parse(requests.map((request) => ({ ...request, required: request.required ?? true })));
    for (const item of this.requested) {
      const key = evaluationCheckKey(item);
      if (this.expected.has(key)) {
        throw new Error('Duplicate requested evaluation scope: ' + key);
      }
      this.expected.set(key, item);
    }
  }

  record(result: EvaluationCheckV6): void {
    const item = EvaluationCheckV6Schema.parse(result);
    const key = evaluationCheckKey(item);
    const expected = this.expected.get(key);
    if (!expected || expected.required !== item.required) {
      throw new Error('Unexpected evaluation result or changed required policy: ' + key);
    }
    if (this.observed.has(key)) {
      throw new Error('Duplicate evaluation result: ' + key);
    }
    this.observed.set(key, item);
  }

  // Unrecorded work is an execution failure, never an implicit clean result.
  finish(): EvaluationCoverageV6 {
    return summarizeEvaluationCoverage(
      this.requested.map((item) => {
        const observed = this.observed.get(evaluationCheckKey(item));
        return (
          observed ?? {
            ...item,
            status: 'not_evaluated',
            reason: {
              code: 'infrastructure_failure',
              message: 'Requested check did not report an evaluation result',
            },
          }
        );
      }),
    );
  }
}
