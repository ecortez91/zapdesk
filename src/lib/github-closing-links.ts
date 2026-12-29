/**
 * The issues open pull requests close, as GitHub itself records them.
 *
 * A closing keyword in the description is one way to link an issue; the
 * *Development* sidebar is another, and it leaves no trace in the pull
 * request's text. GitHub's `closingIssuesReferences` carries both, so the
 * issue listing's text match is completed with it here. It is GraphQL, read
 * by node id in batches: one query covers many pull requests.
 */

const GRAPHQL_URL = 'https://api.github.com/graphql';
const PULLS_PER_QUERY = 50;
const CONCURRENT_QUERIES = 4;
/** More links than this on one pull request leaves its answer incomplete. */
const LINKS_PER_PULL = 25;

const QUERY = `query ClosingLinks($ids: [ID!]!) {
  nodes(ids: $ids) {
    ... on PullRequest {
      id
      closingIssuesReferences(first: ${LINKS_PER_PULL}) {
        pageInfo { hasNextPage }
        nodes { number repository { nameWithOwner } }
      }
    }
  }
}`;

interface LinksNode {
  id?: string;
  closingIssuesReferences?: {
    pageInfo?: { hasNextPage?: boolean };
    nodes?: Array<{ number?: number; repository?: { nameWithOwner?: string } | null } | null>;
  } | null;
}

/** One query's links into `links`; false when any of them could not be read in full. */
async function readBatch(
  ids: string[],
  token: string,
  signal: AbortSignal,
  links: Map<string, string[]>
): Promise<boolean> {
  const response = await fetch(GRAPHQL_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: QUERY, variables: { ids } }),
    signal,
  });
  if (!response.ok) return false;
  const { data, errors } = (await response.json()) as {
    data?: { nodes?: (LinksNode | null)[] };
    errors?: unknown[];
  };
  // Partial data with an error may have dropped a link: not "none".
  if (errors?.length || !Array.isArray(data?.nodes)) return false;
  return ids.every((id, index) => {
    const node = data.nodes?.[index];
    const references = node?.closingIssuesReferences;
    if (node?.id !== id || !Array.isArray(references?.nodes)) return false;
    if (references.pageInfo?.hasNextPage !== false) return false;
    const refs: string[] = [];
    for (const issue of references.nodes) {
      const repo = issue?.repository?.nameWithOwner;
      if (!repo || !issue?.number) return false;
      refs.push(`${repo.toLowerCase()}#${issue.number}`);
    }
    links.set(id, refs);
    return true;
  });
}

/**
 * The issues each pull request closes, by node id, as `owner/repo#123`,
 * lower-cased. Null when some could not be read in full, which a caller must
 * treat as unknown rather than "none". Never rejects.
 *
 * @param ids Pull request node ids, all readable with `token`.
 */
export async function readClosingLinks(
  ids: string[],
  token: string,
  timeoutMs: number
): Promise<Map<string, string[]> | null> {
  const links = new Map<string, string[]>();
  const unique = [...new Set(ids)];
  const batches: string[][] = [];
  for (let i = 0; i < unique.length; i += PULLS_PER_QUERY)
    batches.push(unique.slice(i, i + PULLS_PER_QUERY));
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    for (let i = 0; i < batches.length; i += CONCURRENT_QUERIES) {
      const read = await Promise.all(
        batches
          .slice(i, i + CONCURRENT_QUERIES)
          .map((batch) => readBatch(batch, token, signal, links))
      );
      if (read.includes(false)) return null;
    }
  } catch (error) {
    console.error('[GitHub] Failed to read the pull requests closing links:', error);
    return null;
  }
  return links;
}
