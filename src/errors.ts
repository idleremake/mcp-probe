export class ProbeError extends Error {
  readonly exitCode: number;

  constructor(message: string, exitCode = 2) {
    super(message);
    this.name = "ProbeError";
    this.exitCode = exitCode;
  }
}

export class TransportError extends ProbeError {
  constructor(message: string) {
    super(message, 2);
    this.name = "TransportError";
  }
}

export class UsageError extends ProbeError {
  constructor(message: string) {
    super(message, 2);
    this.name = "UsageError";
  }
}
