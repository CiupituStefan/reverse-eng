using System.Net.Security;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;

namespace Custos.Agent.Core.Api;

/// <summary>
/// Optional SPKI pinning (agent rule 7). A pin is base64(SHA-256(SubjectPublicKeyInfo DER)),
/// the same format as HPKP / `openssl x509 -pubkey | openssl pkey -pubin -outform der | openssl dgst -sha256 -binary | base64`.
/// Pinning is applied IN ADDITION to normal chain validation, never instead of it.
/// </summary>
public static class SpkiPinning
{
    public static string ComputePin(X509Certificate2 cert)
    {
        var spki = cert.PublicKey.ExportSubjectPublicKeyInfo();
        return Convert.ToBase64String(SHA256.HashData(spki));
    }

    public static bool Validate(X509Certificate2? leaf, X509Chain? chain, SslPolicyErrors errors, IReadOnlyCollection<string> pins)
    {
        if (errors != SslPolicyErrors.None || leaf == null) return false;
        if (pins.Count == 0) return true;
        if (pins.Contains(ComputePin(leaf))) return true;
        // Allow pinning an intermediate/root too.
        if (chain != null)
        {
            foreach (var el in chain.ChainElements)
                if (pins.Contains(ComputePin(el.Certificate))) return true;
        }
        return false;
    }

    /// <summary>Creates the production handler: TLS only, optional pins, automatic decompression.</summary>
    public static HttpMessageHandler CreateHandler(IReadOnlyCollection<string>? pins)
    {
        var handler = new SocketsHttpHandler
        {
            AutomaticDecompression = System.Net.DecompressionMethods.All,
            PooledConnectionLifetime = TimeSpan.FromMinutes(10),
        };
        if (pins is { Count: > 0 })
        {
            handler.SslOptions.RemoteCertificateValidationCallback = (_, cert, chain, errors) =>
                Validate(cert as X509Certificate2 ?? (cert != null ? new X509Certificate2(cert) : null), chain, errors, pins);
        }
        return handler;
    }
}
