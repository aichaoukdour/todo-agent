/**
 * @typedef {"in_progress" | "completed" | "failed"} AgentTurnStatus
 */

/**
 * @param {() => Promise<{ id: string, status: AgentTurnStatus } | null>} findDuplicate
 * @param {() => Promise<{ id: string } | null>} findActive
 * @param {() => Promise<string>} insertTurn
 * @returns {Promise<
 *   | { kind: "duplicate", turnId: string, status: AgentTurnStatus }
 *   | { kind: "active", turnId: string, status: "in_progress" }
 *   | { kind: "created", turnId: string, status: "in_progress" }
 * >}
 */
export async function startAgentTurnOnce(findDuplicate, findActive, insertTurn) {
  const duplicate = await findDuplicate();
  if (duplicate) {
    return {
      kind: "duplicate",
      turnId: duplicate.id,
      status: duplicate.status,
    };
  }
  const active = await findActive();
  if (active) {
    return {
      kind: "active",
      turnId: active.id,
      status: "in_progress",
    };
  }
  return {
    kind: "created",
    turnId: await insertTurn(),
    status: "in_progress",
  };
}
