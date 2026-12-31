import { pushApi } from '@/lib/api';

/** Notifications push de l'admin : abonnement de l'appareil + enregistrement sur le serveur. */

export const pushSupported = () =>
  typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

// `serviceWorker.ready` attend indéfiniment si le service worker n'est pas installé : on limite l'attente
const swReady = () => Promise.race([
  navigator.serviceWorker.ready,
  new Promise<never>((_, reject) => setTimeout(
    () => reject(new Error("L'application n'est pas encore prête. Rechargez la page et réessayez.")), 15000)),
]);

async function saveOnServer(sub: PushSubscription) {
  const keys = sub.toJSON().keys!;
  await pushApi.subscribe({ endpoint: sub.endpoint, p256dh: keys.p256dh, auth: keys.auth });
}

/**
 * Renvoie true si l'appareil est abonné. Le réenregistre au passage sur le serveur, qui a pu l'oublier :
 * sans cela l'admin afficherait « Activées » alors que plus rien n'est envoyé.
 */
export async function syncPush(): Promise<boolean> {
  if (!pushSupported() || Notification.permission !== 'granted') return false;
  const sub = await (await swReady()).pushManager.getSubscription();
  if (!sub) return false;
  await saveOnServer(sub);
  return true;
}

export async function enablePush() {
  if (!pushSupported()) throw new Error("Ce navigateur ne gère pas les notifications. Sur iPhone, installez d'abord l'application sur l'écran d'accueil.");
  if (await Notification.requestPermission() !== 'granted')
    throw new Error('Notifications bloquées sur ce téléphone. Autorisez-les pour albourour.com dans les réglages du navigateur.');
  const { data } = await pushApi.vapidKey();
  if (!data.publicKey) throw new Error('Notifications non configurées sur le serveur.');
  const reg = await swReady();
  await (await reg.pushManager.getSubscription())?.unsubscribe(); // repart d'un abonnement neuf
  await saveOnServer(await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: data.publicKey }));
}

export async function disablePush() {
  const sub = await (await swReady()).pushManager.getSubscription();
  if (!sub) return;
  await pushApi.unsubscribe(sub.endpoint).catch(() => {});
  await sub.unsubscribe();
}
