package com.surakshadigi.companion;

/** Wipes local pairing under the state lock, then tells the server without holding it. */
final class UnpairFlow {
    interface Local {
        String token() throws Exception;
        void wipe();
    }

    interface Remote { int revoke(String token) throws Exception; }

    private UnpairFlow() {}

    /** Returns the server's HTTP code. Local state is wiped even if anything here fails. */
    static int run(Object stateLock, Local local, Remote remote) throws Exception {
        String token;
        synchronized (stateLock) {
            try {
                token = local.token();
            } finally {
                local.wipe();
            }
        }
        return remote.revoke(token);
    }
}
