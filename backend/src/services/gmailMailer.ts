import nodemailer from "nodemailer";
import { env } from "../config/env";
import { AppError } from "../middleware/errorHandler";
import { NotificationMessage } from "../types/notification";

export interface Mail {
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}
export type SendMail = (mail: Mail) => Promise<unknown>;

let sender: SendMail | null = null;

/** Solo para las pruebas: evita conectarse a Gmail. */
export function setMailSender(send: SendMail | null) {
  sender = send;
}

export const isGmailConfigured = () => Boolean(env.gmailUser && env.gmailAppPassword);

function gmailSender(): SendMail {
  const transport = nodemailer.createTransport({
    host: "smtp.gmail.com", port: 465, secure: true,
    auth: { user: env.gmailUser, pass: env.gmailAppPassword },
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
  });
  return (mail) => transport.sendMail(mail);
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function buildMail(to: string, message: NotificationMessage, projectUrl: string): Mail {
  const reason = "Recibes este correo porque un Coordinador BIM te incluyó en una alerta del Validador BIM.";
  return {
    from: `"Validador BIM" <${env.gmailUser}>`,
    to,
    subject: message.subject.replace(/[\r\n]+/g, " "),
    text: [message.subject, "", ...message.lines.map((l) => `- ${l}`), "", `Abrir el proyecto: ${projectUrl}`, "", reason].join("\n"),
    html: `<div style="font-family:Arial,sans-serif;color:#1e293b;max-width:600px">
<div style="height:4px;background:#1E4E8C"></div>
<h2 style="font-size:18px">${escapeHtml(message.subject)}</h2>
<ul style="font-size:14px;line-height:1.6;padding-left:20px">${message.lines.map((l) => `<li>${escapeHtml(l)}</li>`).join("")}</ul>
<p><a href="${escapeHtml(projectUrl)}" style="display:inline-block;background:#1E4E8C;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none;font-size:14px">Abrir el proyecto</a></p>
<p style="font-size:12px;color:#64748b">${reason}</p>
</div>`,
  };
}

export async function sendGmail(to: string, message: NotificationMessage, projectUrl: string): Promise<void> {
  if (!isGmailConfigured()) {
    throw new AppError(503, "GMAIL_NOT_CONFIGURED", "Faltan GMAIL_USER y GMAIL_APP_PASSWORD en el servidor.");
  }
  sender ??= gmailSender();
  try {
    await sender(buildMail(to, message, projectUrl));
  } catch (err) {
    // The original error can include the account and the SMTP conversation
    const { code, responseCode } = (err ?? {}) as { code?: string; responseCode?: number };
    if (code === "EAUTH") {
      throw new AppError(502, "GMAIL_AUTH", "Gmail rechazó el usuario o la contraseña de aplicación.");
    }
    throw new AppError(502, "GMAIL_ERROR", `Gmail no pudo enviar el correo (${responseCode ?? code ?? "sin respuesta"}).`);
  }
}
