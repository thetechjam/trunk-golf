import { safeTree, validRoundShape } from '../../../src/roundValidate';

export { validRoundShape, scoreClocks, sectionClocks } from '../../../src/roundValidate';

/** Reject dangerous keys before normalizing clocks or stripping private data. */
export function validRoomPayload(body: Record<string, unknown>): body is Record<string, unknown> & {
  round: Record<string, unknown>;
} {
  return validRoundShape(body.round) && safeTree(body.scoreTs) && safeTree(body.metaTs);
}
