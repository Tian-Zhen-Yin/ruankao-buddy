export class HttpStatusError extends Error {
  readonly status: number;
  readonly statusText: string;

  constructor(status: number, message: string, statusText?: string) {
    super(message);
    this.status = status;
    this.statusText =
      statusText ??
      (status === 400
        ? "400 BAD_REQUEST"
        : status === 404
          ? "404 NOT_FOUND"
          : `${status} ERROR`);
  }
}

export class LlmUnavailableError extends Error {
  readonly reasonCode: string;

  constructor(reasonCode: string, message: string) {
    super(message);
    this.reasonCode = reasonCode;
  }
}
