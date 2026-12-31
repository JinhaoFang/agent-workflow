/**
 * 评分表只比较实际执行的 full 叶节点。沿同分支、对象和命令倒序找到下一次通过；
 * 中间任一对代码指纹变了就不是误报，缺凭据、时段重叠或没有后来通过则不认定。
 * 不根据失败行消失推测某个用例通过，不读取工作区当前内容或猜旧行。
 */
import type { Json } from "./scorecard-records.ts";

type Change = "unchanged" | "changed" | "unknown";
const time = (v: unknown) => new Date(v as string | number).getTime();
const digest = (value: unknown): value is string => typeof value === "string" && /^[\da-f]{64}$/.test(value);

export const failureCases = (rows: Json[]) => {
  const counts = new Map<string, Record<Change, number>>();
  const next = new Map<string, { row: Json; toPass: Change; hasPass: boolean }>();
  const changes = new Map<Json, boolean | null>();
  let unidentifiedFailures = 0;
  for (const row of rows.filter((r) => r.layer === "full").sort((a, b) => time(b.verification.startedAt) - time(a.verification.startedAt))) {
    const v = row.verification;
    const target = row.target;
    const key = JSON.stringify([row.branch, target?.kind, target?.number ?? target?.numbers, v.commandKey]);
    const after = next.get(key);
    const pass = v.exitCode === 0;
    let toPass: Change = "unknown";
    if (pass) toPass = "unchanged";
    else {
      if (row.branch && target?.kind && digest(v.commandKey) && after?.hasPass && time(v.finishedAt) <= time(after.row.verification.startedAt)) {
        const other = after.row.verification.productSnapshot;
        if (digest(v.productSnapshot) && digest(other)) {
          toPass = other === v.productSnapshot ? after.toPass : "changed";
        }
      }
      changes.set(row, toPass === "unknown" ? null : toPass === "changed");
      const names = new Set<string>(Array.isArray(v.failedTests) ? v.failedTests.filter((n: unknown) => typeof n === "string" && n.trim()) : []);
      if (!names.size) unidentifiedFailures++;
      for (const name of names) {
        const c = counts.get(name) ?? { unchanged: 0, changed: 0, unknown: 0 };
        c[toPass]++;
        counts.set(name, c);
      }
    }
    next.set(key, { row, toPass, hasPass: pass || Boolean(after?.hasPass) });
  }
  const list = (category: Change) => [...counts].filter(([, c]) => c[category]).map(([name, c]) => ({
    name, count: c[category], totalFailures: c.changed + c.unknown + c.unchanged,
  })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const groups = { unchanged: list("unchanged"), changed: list("changed"), unknown: list("unknown") };
  const failureCaseCounts = Object.fromEntries(Object.entries(groups).map(([key, cases]) => [key, cases.reduce((sum, c) => sum + c.count, 0)]));
  return { changes, summary: {
    ...(unidentifiedFailures ? { unidentifiedFailures } : {}),
    ...(counts.size ? { failureCaseCounts, failureCases: groups } : {}),
  } };
};
