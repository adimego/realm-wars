declare module 'web-push' {
  export function sendNotification(
    subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
    payload?: string | null,
    options?: {
      TTL?: number;
      urgency?: 'very-low' | 'low' | 'normal' | 'high';
      timeout?: number;
      vapidDetails?: { subject: string; publicKey: string; privateKey: string };
    },
  ): Promise<{ statusCode: number }>;
  export function setVapidDetails(subject: string, publicKey: string, privateKey: string): void;
  export function generateVAPIDKeys(): { publicKey: string; privateKey: string };
  export function generateRequestDetails(
    subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
    payload?: string | null,
    options?: { TTL?: number; vapidDetails?: { subject: string; publicKey: string; privateKey: string } },
  ): { headers: Record<string, string>; body: Uint8Array };

}
