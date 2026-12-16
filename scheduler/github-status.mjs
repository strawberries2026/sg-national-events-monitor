// Read-only preview. Never dispatches a workflow.
const endpoint = 'https://api.github.com/repos/strawberries2026/sg-national-events-monitor/actions/workflows/refresh-events.yml/runs';
export async function workflowStatus(token, fetcher = fetch) {
  if (typeof token !== 'string' || !token.trim()) return {state:'unknown',reason:'missing_credentials'};
  try {
    for (const status of ['queued','in_progress','waiting','requested','pending']) {
      const response = await fetcher(endpoint + '?per_page=1&status=' + status, {
        headers: {Authorization: 'Bearer ' + token, Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'},
        redirect:'manual', signal:AbortSignal.timeout(8000)
      });
      if (!response.ok) return {state:'unknown',reason:'api_failure',httpStatus:response.status};
      const data = await response.json();
      if (!Array.isArray(data.workflow_runs) || !Number.isSafeInteger(data.total_count) || data.total_count < 0) return {state:'unknown',reason:'invalid_response'};
      if (data.total_count > 0 || data.workflow_runs.length > 0) return {state:'active'};
    }
    return {state:'no_active_run_observed'};
  } catch { return {state:'unknown',reason:'request_failed'}; }
}
