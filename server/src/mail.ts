// How the square sends an email. Which service carries it is one object with one function, so that choosing one is a
// small change. None is chosen yet: all there is, is the pretend one, for development and tests.

export interface Mail { to: string; subject: string; text: string }
export interface Mailer { send(m: Mail): Promise<void> }

/** Sends nothing: it writes each email in the terminal, whole, link included. For development only (main.ts sees to it). */
export const pretendMailer: Mailer = {
  async send(m) {
    console.log(`\n--- An email that wasn't sent (development) ---\nTo: ${m.to}\nSubject: ${m.subject}\n\n${m.text}\n---\n`);
  },
};
