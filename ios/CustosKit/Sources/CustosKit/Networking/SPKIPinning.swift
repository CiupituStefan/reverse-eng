import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// SHA-256 of the DER SubjectPublicKeyInfo, base64-encoded (same format as HPKP / `openssl ... | base64`).
/// Optional per contract section 6.7. Only compiled where Security + CryptoKit exist (Apple platforms).
#if canImport(Security) && canImport(CryptoKit)
import CryptoKit
import Security

public final class SPKIPinningDelegate: NSObject, URLSessionDelegate, @unchecked Sendable {
    private let pins: Set<String>

    /// - Parameter pins: base64(SHA-256(SPKI DER)) of acceptable keys (leaf or intermediate).
    public init(pins: Set<String>) {
        self.pins = pins
    }

    public func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
                           completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust,
              let trust = challenge.protectionSpace.serverTrust else {
            completionHandler(.performDefaultHandling, nil)
            return
        }
        // Standard chain validation first; pinning is an additional constraint.
        var error: CFError?
        guard SecTrustEvaluateWithError(trust, &error) else {
            completionHandler(.cancelAuthenticationChallenge, nil)
            return
        }
        if pins.isEmpty {
            completionHandler(.performDefaultHandling, nil)
            return
        }
        let chain = (SecTrustCopyCertificateChain(trust) as? [SecCertificate]) ?? []
        for cert in chain {
            if let hash = Self.spkiHash(of: cert), pins.contains(hash) {
                completionHandler(.useCredential, URLCredential(trust: trust))
                return
            }
        }
        completionHandler(.cancelAuthenticationChallenge, nil)
    }

    // ASN.1 SPKI headers for the key types we support.
    private static let rsa2048Header: [UInt8] = [
        0x30, 0x82, 0x01, 0x22, 0x30, 0x0D, 0x06, 0x09, 0x2A, 0x86, 0x48, 0x86, 0xF7, 0x0D, 0x01, 0x01,
        0x01, 0x05, 0x00, 0x03, 0x82, 0x01, 0x0F, 0x00,
    ]
    private static let rsa4096Header: [UInt8] = [
        0x30, 0x82, 0x02, 0x22, 0x30, 0x0D, 0x06, 0x09, 0x2A, 0x86, 0x48, 0x86, 0xF7, 0x0D, 0x01, 0x01,
        0x01, 0x05, 0x00, 0x03, 0x82, 0x02, 0x0F, 0x00,
    ]
    private static let ecP256Header: [UInt8] = [
        0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x02, 0x01, 0x06, 0x08, 0x2A,
        0x86, 0x48, 0xCE, 0x3D, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00,
    ]
    private static let ecP384Header: [UInt8] = [
        0x30, 0x76, 0x30, 0x10, 0x06, 0x07, 0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x02, 0x01, 0x06, 0x05, 0x2B,
        0x81, 0x04, 0x00, 0x22, 0x03, 0x62, 0x00,
    ]

    static func spkiHash(of cert: SecCertificate) -> String? {
        guard let key = SecCertificateCopyKey(cert),
              let attrs = SecKeyCopyAttributes(key) as? [CFString: Any],
              let keyType = attrs[kSecAttrKeyType] as? String,
              let bits = attrs[kSecAttrKeySizeInBits] as? Int,
              let raw = SecKeyCopyExternalRepresentation(key, nil) as Data? else { return nil }
        let header: [UInt8]
        switch (keyType, bits) {
        case (kSecAttrKeyTypeRSA as String, 2048): header = rsa2048Header
        case (kSecAttrKeyTypeRSA as String, 4096): header = rsa4096Header
        case (kSecAttrKeyTypeECSECPrimeRandom as String, 256): header = ecP256Header
        case (kSecAttrKeyTypeECSECPrimeRandom as String, 384): header = ecP384Header
        default: return nil
        }
        var spki = Data(header)
        spki.append(raw)
        return Data(SHA256.hash(data: spki)).base64EncodedString()
    }
}
#endif
