package com.longbridge.nsh;

public class NshHostReply {
    public native void resolve(Object value);

    public native void reject(String message);
}
