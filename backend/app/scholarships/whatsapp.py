"""Compatibility shim — WhatsApp lives under app.integrations.whatsapp."""

from app.integrations.whatsapp.client import logout, qr, send, status

__all__ = ["logout", "qr", "send", "status"]
