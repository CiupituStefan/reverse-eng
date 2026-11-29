import { ConsentScope } from '../common/consent';

/** Bump when the wording of the transparency notice changes materially. */
export const POLICY_VERSION = '2026-11-01';

type Lang = 'ro' | 'en';

const SCOPE_TEXT: Record<Lang, Record<ConsentScope, { title: string; description: string }>> = {
  ro: {
    DEVICE_INFO: { title: 'Informații despre dispozitiv', description: 'Model, versiunea sistemului, nivelul bateriei, tipul conexiunii și permisiunile acordate aplicației. Obligatoriu.' },
    APP_USAGE: { title: 'Timpul de utilizare a aplicațiilor', description: 'Ce aplicație este în prim-plan și cât timp. Nu se citește conținutul aplicațiilor.' },
    APP_INVENTORY: { title: 'Lista aplicațiilor instalate', description: 'Numele și versiunea aplicațiilor instalate, plus instalările și dezinstalările.' },
    LOCATION: { title: 'Localizare', description: 'Poziția GPS la intervalul stabilit și alerte la intrarea/ieșirea din zonele definite.' },
    WEB_HISTORY: { title: 'Istoric de navigare', description: 'Adresele vizitate, doar unde sistemul le pune la dispoziție printr-un API oficial.' },
    SESSIONS: { title: 'Sesiuni Windows', description: 'Momentele de conectare, deconectare, blocare și deblocare.' },
    USB: { title: 'Dispozitive USB', description: 'Numele și identificatorii dispozitivelor USB conectate. Nu se copiază fișiere.' },
    PRINT: { title: 'Imprimare', description: 'Imprimanta, numele documentului și numărul de pagini. Nu se copiază conținutul.' },
    FILES: { title: 'Fișiere în dosare autorizate', description: 'Crearea, modificarea, ștergerea și redenumirea fișierelor doar în dosarele afișate aici.' },
    NETWORK: { title: 'Conexiuni de rețea', description: 'Adresa și portul la care se conectează programele. Nu se citește traficul.' },
    SCREENSHOTS: { title: 'Capturi de ecran la cerere', description: 'Administratorul poate cere o captură; de fiecare dată apare o notificare vizibilă pe ecran.' },
    PARENTAL_CONTROLS: { title: 'Reguli de utilizare', description: 'Limite de timp, aplicații restricționate și program de odihnă, cu notificări când se aplică.' },
  },
  en: {
    DEVICE_INFO: { title: 'Device information', description: 'Model, OS version, battery level, connection type and permissions granted to the app. Required.' },
    APP_USAGE: { title: 'App usage time', description: 'Which app is in the foreground and for how long. App content is never read.' },
    APP_INVENTORY: { title: 'Installed apps', description: 'Name and version of installed apps, plus installs and removals.' },
    LOCATION: { title: 'Location', description: 'GPS position at the configured interval and alerts when entering/leaving defined zones.' },
    WEB_HISTORY: { title: 'Browsing history', description: 'Visited addresses, only where the OS exposes them through an official API.' },
    SESSIONS: { title: 'Windows sessions', description: 'Logon, logoff, lock and unlock times.' },
    USB: { title: 'USB devices', description: 'Name and identifiers of connected USB devices. No files are copied.' },
    PRINT: { title: 'Printing', description: 'Printer, document name and page count. Content is not copied.' },
    FILES: { title: 'Files in authorised folders', description: 'Create, change, delete and rename events only in the folders listed here.' },
    NETWORK: { title: 'Network connections', description: 'Address and port programs connect to. Traffic is never read.' },
    SCREENSHOTS: { title: 'On-demand screenshots', description: 'The administrator can request a screenshot; a visible notice appears every time.' },
    PARENTAL_CONTROLS: { title: 'Usage rules', description: 'Time limits, restricted apps and downtime, with notices when they apply.' },
  },
};

const BODY: Record<Lang, { title: string; body: string }> = {
  ro: {
    title: 'Notă de transparență Custos',
    body: [
      'Acest dispozitiv va fi conectat la o platformă privată Custos administrată de proprietarul sau tutorele autorizat al dispozitivului.',
      '',
      '**Ce înseamnă:** datele bifate mai jos sunt trimise criptat (TLS) către serverul administratorului și stocate criptat. Nimic altceva nu este colectat.',
      '',
      '**Ce NU face Custos:** nu citește mesaje, e-mailuri sau conversații, nu înregistrează apeluri, nu folosește microfonul sau camera, nu înregistrează tastele apăsate și nu se ascunde.',
      '',
      '**Drepturile tale:** poți vedea oricând ce se colectează din ecranul principal al aplicației, poți modifica acordul, te poți deconecta, iar aplicația se dezinstalează normal. Poți cere administratorului ștergerea datelor.',
      '',
      'Bifează doar categoriile cu care ești de acord.',
    ].join('\n'),
  },
  en: {
    title: 'Custos transparency notice',
    body: [
      'This device will be connected to a private Custos platform run by the device owner or an authorised guardian.',
      '',
      '**What this means:** the categories ticked below are sent encrypted (TLS) to the administrator’s server and stored encrypted. Nothing else is collected.',
      '',
      '**What Custos does NOT do:** it does not read messages, e-mail or chats, record calls, use the microphone or camera, log keystrokes, or hide itself.',
      '',
      '**Your rights:** you can always see what is collected from the app’s main screen, change your consent, disconnect, and uninstall normally. You can ask the administrator to delete the data.',
      '',
      'Tick only the categories you agree to.',
    ].join('\n'),
  },
};

export function policyText(lang: string | undefined) {
  const l: Lang = lang === 'en' ? 'en' : 'ro';
  return {
    policyVersion: POLICY_VERSION,
    language: l,
    title: BODY[l].title,
    body: BODY[l].body,
    scopes: (Object.keys(SCOPE_TEXT[l]) as ConsentScope[]).map((scope) => ({ scope, ...SCOPE_TEXT[l][scope] })),
  };
}
