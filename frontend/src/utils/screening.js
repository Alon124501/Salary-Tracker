// "חברה · סניף" for a screening branch ({name, company: {name}|null}).
export function branchLabel(branch) {
  if (!branch) return '';
  return branch.company?.name ? `${branch.company.name} · ${branch.name}` : branch.name;
}
