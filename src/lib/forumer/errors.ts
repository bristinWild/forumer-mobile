export class ForumerError extends Error {
  status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "ForumerError";
    this.status = status;
  }
}
