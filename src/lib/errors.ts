// Expected business-rule failures that can safely return their message to the client.
// Unexpected errors still fall through to the generic 500 handler in app.ts.
export class AppError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
  }
}
