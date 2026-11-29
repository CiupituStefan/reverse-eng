using Custos.Agent.Core.Contract;

namespace Custos.Agent.Windows.UI;

/// <summary>Plain-language, Windows-specific description of exactly what each scope collects (shown in the tray windows).</summary>
internal static class ScopeTexts
{
    public static string Title(string scope, PolicyText? text)
        => text?.Scopes.FirstOrDefault(s => s.Scope == scope)?.Title ?? scope;

    public static readonly IReadOnlyDictionary<string, string> WhatIsCollected = new Dictionary<string, string>
    {
        [ConsentScopes.DeviceInfo] = "Numele și modelul calculatorului, versiunea Windows, nivelul bateriei, tipul conexiunii (Wi-Fi/Ethernet), versiunea agentului.",
        [ConsentScopes.AppUsage] = "Ce program este în prim-plan și cât timp (numele fișierului .exe și descrierea lui). NU se citesc titlurile ferestrelor sau conținutul.",
        [ConsentScopes.AppInventory] = "Lista programelor instalate (nume, versiune), din lista „Aplicații instalate” a Windows.",
        [ConsentScopes.Sessions] = "Momentele de deblocare/blocare, conectare/deconectare și oprire pentru utilizatorul curent.",
        [ConsentScopes.Usb] = "Conectarea/deconectarea dispozitivelor USB: nume, ID producător/produs, număr de serie. NU se citește conținutul stick-urilor.",
        [ConsentScopes.Print] = "Lucrările de imprimare: imprimanta, numele documentului, numărul de pagini. NU se copiază conținutul documentului.",
        [ConsentScopes.Files] = "Crearea/modificarea/ștergerea/redenumirea fișierelor DOAR în folderele aprobate de administrator (listate mai jos). Doar numele și calea — NU conținutul.",
        [ConsentScopes.Network] = "Conexiunile de rețea noi: programul, adresa IP și portul de destinație. NU se interceptează traficul și NU se citește conținutul.",
        [ConsentScopes.Screenshots] = "Capturi de ecran DOAR la cererea explicită a administratorului; de fiecare dată apare un anunț vizibil pe ecran înainte de captură.",
        [ConsentScopes.ParentalControls] = "Reguli stabilite de administrator (aplicații blocate, limite zilnice, perioadă de pauză). Pe Windows agentul doar AVERTIZEAZĂ și raportează; nu închide programe.",
    };

    public static readonly string[] NeverCollected =
    {
        "Tastele apăsate (fără keylogger)",
        "Conținutul mesajelor, e-mailurilor sau al conversațiilor",
        "Microfonul sau camera",
        "Titlurile ferestrelor și conținutul documentelor",
        "Conținutul traficului de rețea și parolele",
        "Fișiere din afara folderelor aprobate",
    };
}
