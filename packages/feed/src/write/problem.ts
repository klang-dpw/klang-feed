/** Why a feed isn't written: something its owner has to put right, in words for them. */
export class NotWritten extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'NotWritten';
  }
}
/** What lies where the feed is published isn't what its keys signed. */
export class Damaged extends NotWritten {}
