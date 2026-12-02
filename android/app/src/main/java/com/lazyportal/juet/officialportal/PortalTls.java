package com.lazyportal.juet.officialportal;

import android.content.Context;
import android.net.http.X509TrustManagerExtensions;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.KeyStore;
import java.security.cert.Certificate;
import java.security.cert.CertificateException;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManager;
import javax.net.ssl.TrustManagerFactory;
import javax.net.ssl.X509TrustManager;

/** JUET omits its GoDaddy intermediate chain links (G2 and R1v1 -> R1-cross-G2).
 * Supply those missing links as untrusted intermediates, then ask Android to
 * validate against its normal roots. This does NOT install a trust anchor or
 * bypass TLS/hostname checks. The per-connection socket factory applies only to
 * the pinned host. */
public final class PortalTls implements PortalTransport.Connections {
    interface ServerTrust { void check(X509Certificate[] chain, String authType) throws CertificateException; }
    private final String host;
    private final byte[] intermediatePem;
    private volatile SSLSocketFactory sockets;

    public PortalTls(Context context, PortalPolicy policy) throws Exception {
        host = new URL(policy.upstream).getHost();
        try (InputStream input = context.getAssets().open("official-portal-intermediate.pem");
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            int count;
            while ((count = input.read(buffer)) != -1) {
                output.write(buffer, 0, count);
            }
            intermediatePem = output.toByteArray();
        }
    }

    /** Pre-initializes Android's system TrustManager and SSLContext off the UI thread. */
    public void warmUp() {
        try {
            getSocketFactory();
        } catch (IOException ignored) {
            // Actual request open() will surface the failure if TLS remains unavailable.
        }
    }

    private SSLSocketFactory getSocketFactory() throws IOException {
        SSLSocketFactory current = sockets;
        if (current != null) return current;
        synchronized (this) {
            if (sockets != null) return sockets;
            try {
                List<X509Certificate> intermediates = new ArrayList<>();
                for (Certificate cert : CertificateFactory.getInstance("X.509")
                        .generateCertificates(new ByteArrayInputStream(intermediatePem))) {
                    intermediates.add((X509Certificate) cert);
                }
                TrustManagerFactory factory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
                factory.init((KeyStore) null);
                X509TrustManager system = null;
                for (TrustManager manager : factory.getTrustManagers()) {
                    if (manager instanceof X509TrustManager) system = (X509TrustManager) manager;
                }
                if (system == null) throw new CertificateException("System certificate validation unavailable");
                X509TrustManagerExtensions platform = new X509TrustManagerExtensions(system);
                X509TrustManager supplemented = supplement(system, intermediates, (chain, auth) -> platform.checkServerTrusted(chain, auth, host));
                SSLContext tls = SSLContext.getInstance("TLS");
                tls.init(null, new TrustManager[] { supplemented }, null);
                sockets = tls.getSocketFactory();
                return sockets;
            } catch (Exception error) {
                throw new IOException("TLS initialization failed", error);
            }
        }
    }

    static X509TrustManager supplement(X509TrustManager system, X509Certificate intermediate, ServerTrust trusted) {
        return supplement(system, Collections.singletonList(intermediate), trusted);
    }

    static X509TrustManager supplement(X509TrustManager system, List<X509Certificate> intermediates, ServerTrust trusted) {
        return new X509TrustManager() {
            @Override public void checkServerTrusted(X509Certificate[] chain, String authType) throws CertificateException {
                try { trusted.check(chain, authType); }
                catch (CertificateException original) {
                    if (chain == null || chain.length == 0) throw original;
                    List<X509Certificate> completed = new ArrayList<>(Arrays.asList(chain));
                    Set<X509Certificate> used = new HashSet<>(completed);
                    while (true) {
                        X509Certificate tail = completed.get(completed.size() - 1);
                        X509Certificate next = null;
                        for (X509Certificate candidate : intermediates) {
                            if (!used.contains(candidate) && tail.getIssuerX500Principal().equals(candidate.getSubjectX500Principal())) {
                                next = candidate;
                                break;
                            }
                        }
                        if (next == null) break;
                        next.checkValidity();
                        completed.add(next);
                        used.add(next);
                    }
                    if (completed.size() == chain.length) throw original;
                    // Still rejects bad signatures, expired certificates,
                    // untrusted roots and the wrong hostname via Android.
                    trusted.check(completed.toArray(new X509Certificate[0]), authType);
                }
            }
            @Override public void checkClientTrusted(X509Certificate[] chain, String authType) throws CertificateException { system.checkClientTrusted(chain, authType); }
            @Override public X509Certificate[] getAcceptedIssuers() { return system.getAcceptedIssuers(); }
        };
    }

    @Override public HttpURLConnection open(URL url) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) url.openConnection();
        if (connection instanceof HttpsURLConnection && host.equals(url.getHost()) && (url.getPort() == -1 || url.getPort() == 443)) {
            ((HttpsURLConnection) connection).setSSLSocketFactory(getSocketFactory());
            // The platform hostname verifier is intentionally left unchanged.
        }
        return connection;
    }
}
