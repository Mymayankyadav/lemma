package io.github.mymayankyadav.lemma;

class LemmaNativePlugin {
    static boolean failSignal;

    static void signal(String event) {
        if (failSignal && event.equals("shareReceived")) throw new IllegalStateException("Bridge is unavailable");
    }
}
