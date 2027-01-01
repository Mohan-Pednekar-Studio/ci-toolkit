// Source-only observation for #44. No admission or delivery decision may consume
// this value as proof of archive equivalence: runtime configuration, signing,
// toolchain, resolved dependencies and actual signed receipt are separate.
import { createHash } from 'node:crypto';
const SHA = /^[a-f0-9]{40}$/;

const compareBytes = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b));
const gitTreeHash = bytes => createHash('sha1')
  .update(`tree ${bytes.length}\0`).update(bytes).digest('hex');
const validPath = path => typeof path === 'string' && path.length &&
  Buffer.from(path, 'utf8').toString('utf8') === path &&
  !/[\x00-\x1f\x7f\\]/.test(path) &&
  path.split('/').every(part => part && part !== '.' && part !== '..' &&
    part.toLowerCase() !== '.git');
const basename = path => path.slice(path.lastIndexOf('/') + 1);
const dirname = path => path.slice(0, Math.max(0, path.lastIndexOf('/')));

// Reconstruct every Git tree object from the recursive response, including
// excluded files. A truncated, omitted, altered or ambiguous entry cannot
// become an apparently equivalent projection. expectedTreeSha must come from
// the caller's independently verified exact source commit.
export function verifyCompleteTree(expectedTreeSha, response) {
  if (typeof expectedTreeSha !== 'string' || !SHA.test(expectedTreeSha) || response?.sha !== expectedTreeSha ||
      response.truncated !== false || !Array.isArray(response.tree))
    throw new Error('Unverified complete source tree');
  const nodes = new Map();
  const children = new Map([['', []]]);
  for (const entry of response.tree) {
    if (!entry || !validPath(entry.path) || typeof entry.sha !== 'string' || !SHA.test(entry.sha) ||
        nodes.has(entry.path))
      throw new Error('Malformed or duplicate source tree entry');
    const isTree = entry.type === 'tree' && entry.mode === '040000';
    const isFile = entry.type === 'blob' && ['100644', '100755'].includes(entry.mode);
    if (!isTree && !isFile)
      throw new Error('Unsupported source tree entry mode or type');
    nodes.set(entry.path, { path: entry.path, mode: entry.mode, sha: entry.sha, isTree });
    if (isTree) children.set(entry.path, []);
  }
  for (const node of nodes.values()) {
    const parent = dirname(node.path);
    if (!children.has(parent)) throw new Error('Missing or non-directory source parent');
    children.get(parent).push(node);
  }
  for (const [path, entries] of children) {
    const sorted = entries.slice().sort((a, b) => compareBytes(
      basename(a.path) + (a.isTree ? '/' : ''),
      basename(b.path) + (b.isTree ? '/' : '')));
    const bytes = Buffer.concat(sorted.flatMap(entry => [
      Buffer.from(`${entry.isTree ? '40000' : entry.mode} ${basename(entry.path)}\0`),
      Buffer.from(entry.sha, 'hex'),
    ]));
    if (gitTreeHash(bytes) !== (path ? nodes.get(path).sha : expectedTreeSha))
      throw new Error('Source tree object does not match its exact hash');
  }
  return [...nodes.values()].filter(node => !node.isTree);
}


// Verify exact ancestry and the entire net path delta, including both rename
// endpoints. No guessed prefix, partial compare, mode drift or unknown path
// can qualify. Paths/anchors/repository identity are trusted reviewed caller
// configuration, not data supplied by the provider or by a PR.
export function observeReviewedSourceDelta({ repository, repositoryId, metadata, base, head, before, after, comparison, contract } = {}) {
  try {
    if (typeof repository !== 'string' || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository) ||
      !Number.isSafeInteger(repositoryId) || repositoryId <= 0 ||
      contract?.repository !== repository || contract.repositoryId !== repositoryId ||
      metadata?.id !== repositoryId || metadata.full_name !== repository || metadata.private !== false ||
      !SHA.test(base ?? '') || !SHA.test(head ?? '') || base === head ||
      before?.commit?.sha !== base || after?.commit?.sha !== head ||
      !SHA.test(before.commit.tree?.sha ?? '') || !SHA.test(after.commit.tree?.sha ?? '')) return null;
    const anchors = contract.anchors, ignored = contract.reviewedNonNativePaths;
    if (!Array.isArray(anchors) || !anchors.length || !Array.isArray(ignored) || !ignored.length) return null;
    const validMode = m => m === '100644' || m === '100755';
    const paths = new Set(), fixed = new Set();
    for (const p of ignored) {
      if (!validPath(p?.path) || !validMode(p.mode) || paths.has(p.path)) return null;
      paths.add(p.path);
    }
    for (const a of anchors) {
      if (!validPath(a?.path) || !validMode(a.mode) || !SHA.test(a.sha ?? '') ||
        paths.has(a.path) || fixed.has(a.path)) return null;
      fixed.add(a.path);
    }
    // GitHub compare caps: treat a cap, incomplete list, diverged history
    // or ambiguous provider metadata as no useful observation.
    const positive = n => Number.isSafeInteger(n) && n > 0;
    if (comparison?.status !== 'ahead' || comparison.base_commit?.sha !== base ||
      comparison.merge_base_commit?.sha !== base || comparison.behind_by !== 0 ||
      !positive(comparison.ahead_by) || comparison.ahead_by >= 250 ||
      comparison.total_commits !== comparison.ahead_by || !Array.isArray(comparison.commits) ||
      comparison.commits.length !== comparison.total_commits ||
      comparison.commits.at(-1)?.sha !== head ||
      comparison.commits.some(c => !SHA.test(c?.sha ?? '')) ||
      new Set(comparison.commits.map(c => c.sha)).size !== comparison.commits.length ||
      !Array.isArray(comparison.files) || !comparison.files.length || comparison.files.length >= 300) return null;
    const read = x => new Map(verifyCompleteTree(x.commit.tree.sha, x.response).map(p => [p.path,p]));
    const a = read(before), b = read(after);
    for (const anchor of anchors) {
      for (const tree of [a,b]) {
        const v = tree.get(anchor.path);
        if (v?.sha !== anchor.sha || v.mode !== anchor.mode) return null;
      }
    }
    const delta = [...new Set([...a.keys(),...b.keys()])].sort(compareBytes).filter(p => {
      const old = a.get(p), current = b.get(p);
      return old?.sha !== current?.sha || old?.mode !== current?.mode;
    });
    if (!delta.length) return null;
    const changed = new Set();
    for (const file of comparison.files) {
      if (!validPath(file?.filename) || !['added','modified','removed','renamed'].includes(file.status) ||
        changed.has(file.filename)) return null;
      const old = a.get(file.filename), current = b.get(file.filename);
      if (file.status === 'renamed') {
        const oldPath = file.previous_filename;
        if (!validPath(oldPath) || oldPath === file.filename || changed.has(oldPath) ||
          old || !current || !a.has(oldPath) || b.has(oldPath)) return null;
        changed.add(oldPath);
      } else {
        if (file.previous_filename !== undefined) return null;
        if (file.status === 'added' && (old || !current) ||
          file.status === 'removed' && (!old || current) ||
          file.status === 'modified' && (!old || !current)) return null;
      }
      changed.add(file.filename);
    }
    if (changed.size !== delta.length || delta.some(p => !changed.has(p))) return null;
    for (const path of delta) {
      const rule = ignored.find(p => p.path === path), old = a.get(path), current = b.get(path);
      if (!rule || old && old.mode !== rule.mode || current && current.mode !== rule.mode) return null;
    }
    return { kind:'reviewed-source-delta-v1', repository, repositoryId, base, head,
      beforeTree:before.commit.tree.sha, afterTree:after.commit.tree.sha,
      changedPaths:delta, advisoryOnly:true };
  } catch { return null; }
}
