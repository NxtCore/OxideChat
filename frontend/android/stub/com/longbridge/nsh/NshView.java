package com.longbridge.nsh;

public class NshView extends android.widget.FrameLayout {
    public interface HostHandler {
        void handle(Object data, NshHostReply reply);
    }

    public NshView(android.content.Context context) {
        super(context);
    }

    public native void handle(String name, HostHandler handler);

    public native boolean loadAssetBundle(String directory);
}
