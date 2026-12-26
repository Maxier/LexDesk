// The same selection can be edited across a person's roles or across a role's members.
export function reconcileRoleSelection(selected: string[], direct: string[], defaults: string[], excluded: string[]) {
  const defaultIds = new Set(defaults)
  const directIds = new Set(direct)
  const selectedIds = new Set(selected)
  return {
    direct: selected.filter(id => !defaultIds.has(id) || directIds.has(id)),
    excluded: [...new Set([...excluded, ...defaults])].filter(id => !selectedIds.has(id)),
  }
}
