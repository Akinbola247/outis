/** An error whose message is meant for the person using the wallet. */
export class Refused extends Error { constructor(readonly status: 400 | 401 | 404 | 409 | 425 | 503, message: string) { super(message); } }
