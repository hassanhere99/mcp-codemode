export class BridgeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}
export class BudgetExceededError extends BridgeError {}
export class PolicyDeniedError extends BridgeError {}
export class ArgsInvalidError extends BridgeError {}
export class ApprovalDeniedError extends BridgeError {}
/** Wraps backend failures; carries the message string only. */
export class BackendError extends BridgeError {}
