function checkMoc3ImportBudget(files: readonly {size:number}[]): {ok:boolean; totalBytes:number; reason?:string} {
  if (!files || files.length === 0) return { ok: false, totalBytes: 0, reason: "导出目录为空" };
  if (files.length > 256) return { ok: false, totalBytes: 0, reason: "文件数量超过 256" };
  let total = 0;
  for (const f of files) {
    if (!Number.isSafeInteger(f.size) || f.size < 0) return { ok: false, totalBytes: 0, reason: "文件大小无效" };
    const remaining = 134217728 - total;
    if (f.size > remaining) return { ok: false, totalBytes: 0, reason: "导出目录超过 128 MiB" };
    total += f.size;
  }
  return { ok: true, totalBytes: total };
}
export { checkMoc3ImportBudget };
