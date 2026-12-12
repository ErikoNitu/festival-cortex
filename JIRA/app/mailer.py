"""Send invite emails over SMTP. Without SMTP settings nothing is sent and the caller shows the link instead."""

import logging
import os
import smtplib
from email.message import EmailMessage

log = logging.getLogger("tickets.mail")


def configured() -> bool:
    return bool(os.environ.get("SMTP_HOST") and os.environ.get("SMTP_FROM"))


def send_invite(to: str, link: str, invited_by: str) -> bool:
    """True if the email went out."""
    if not configured():
        return False
    msg = EmailMessage()
    msg["Subject"] = "Invitație: cont de manager pe Tichete"
    msg["From"] = os.environ["SMTP_FROM"]
    msg["To"] = to
    msg.set_content(
        f"Salut,\n\n{invited_by} te-a invitat să fii manager în aplicația de tichete.\n"
        f"Îți faci contul aici (linkul e valabil 7 zile și merge o singură dată):\n\n{link}\n"
    )
    try:
        port = int(os.environ.get("SMTP_PORT", "587"))
        cls = smtplib.SMTP_SSL if port == 465 else smtplib.SMTP
        with cls(os.environ["SMTP_HOST"], port, timeout=15) as smtp:
            if port != 465:
                smtp.starttls()
            if os.environ.get("SMTP_USER"):
                smtp.login(os.environ["SMTP_USER"], os.environ.get("SMTP_PASSWORD", ""))
            smtp.send_message(msg)
        return True
    except (smtplib.SMTPException, OSError) as e:
        log.warning("Invite email to %s failed: %s", to, e)
        return False
