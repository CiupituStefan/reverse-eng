import type { Platform } from "./types";

/** Honest notes about what each platform's agent can and cannot do. */
export const PLATFORM_NOTES = {
  usage: {
    IOS: "iOS nu permite aplicațiilor terțe să citească timpul de utilizare per aplicație (Screen Time nu expune aceste date). Pentru dispozitivele iOS nu vor apărea date aici.",
  },
  applications: {
    IOS: "iOS nu permite listarea aplicațiilor instalate de către aplicații terțe; inventarul nu este disponibil pe iOS.",
  },
  blocking: {
    ANDROID:
      "Pe Android, blocarea aplicațiilor și limitele sunt consultative: agentul afișează un ecran de avertizare peste aplicație, dar utilizatorul îl poate ocoli (de ex. dezactivând permisiunile sau dezinstalând agentul).",
    IOS: "Pe iOS, limitele și blocarea depind de cadrul Screen Time (Family Controls) și de autorizarea dată pe dispozitiv; unele reguli pot să nu fie aplicate.",
    WINDOWS: "Pe Windows, agentul aplică regulile pentru contul de utilizator monitorizat; un administrator local le poate dezactiva.",
  },
  screenshots:
    "Capturile de ecran sunt disponibile doar pe Windows, cu consimțământul „Capturi de ecran”. Utilizatorul vede o notificare vizibilă la fiecare captură.",
  watchedFolders: "Folderele monitorizate se aplică doar agentului Windows, cu consimțământul „Fișiere”.",
  location: {
    IOS: "Pe iOS, frecvența actualizărilor de localizare în fundal este decisă de sistem și poate fi mai rară decât intervalul configurat.",
  },
} as const;

export function noteFor(map: Partial<Record<Platform, string>>, platform: Platform | undefined): string | null {
  return platform ? (map[platform] ?? null) : null;
}
