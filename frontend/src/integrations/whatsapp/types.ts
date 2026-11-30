export type WhatsappStatus = {
  service?: string;
  connected: boolean;
  hasQr?: boolean;
  initializing?: boolean;
  connectedAt?: string | null;
  lastEvent?: string;
  error?: string;
};

export type WhatsappQr = WhatsappStatus & {
  qr: string | null;
};

export type WhatsappParamDef = {
  key: string;
  required?: boolean;
  system?: boolean;
  default?: string;
};

export type WhatsappProfile = {
  id: string;
  key: string;
  system: boolean;
  label: string;
  style: string;
  template: string;
  params: WhatsappParamDef[];
  media?: { source?: string; kind?: string } | null;
  updated_at?: string | null;
};

export const WHATSAPP_STYLES = [
  "text",
  "image",
  "document",
  "image_then_text",
  "text_then_image",
] as const;

export type WhatsappStyle = (typeof WHATSAPP_STYLES)[number];
