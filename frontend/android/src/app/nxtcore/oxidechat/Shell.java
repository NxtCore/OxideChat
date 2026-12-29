package app.nxtcore.oxidechat;

import android.app.Activity;
import android.app.Application;
import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import com.longbridge.nsh.NshView;

/**
 * Reloads the interface selected by the native updater.
 * Android creates a provider with the app's process, before its activity.
 */
public final class Shell extends ContentProvider implements Application.ActivityLifecycleCallbacks {
    @Override
    public boolean onCreate() {
        ((Application) getContext().getApplicationContext()).registerActivityLifecycleCallbacks(this);
        return true;
    }

    @Override
    public void onActivityStarted(Activity activity) {
        NshView view = find(activity.getWindow().getDecorView());
        if (view == null) return;
        view.handle("shell.run", (ignored, reply) -> {
            if (!view.post(() -> {
                try {
                    if (view.loadAssetBundle("nsh")) reply.resolve(null);
                    else reply.reject("NSH refused the interface bundle");
                } catch (RuntimeException error) {
                    reply.reject(error.toString());
                }
            })) {
                reply.reject("NSH view is not attached");
            }
        });
    }

    private static NshView find(View view) {
        if (view instanceof NshView) return (NshView) view;
        if (!(view instanceof ViewGroup)) return null;
        ViewGroup group = (ViewGroup) view;
        for (int i = 0; i < group.getChildCount(); i++) {
            NshView found = find(group.getChildAt(i));
            if (found != null) return found;
        }
        return null;
    }

    @Override public void onActivityCreated(Activity activity, Bundle state) {}
    @Override public void onActivityResumed(Activity activity) {}
    @Override public void onActivityPaused(Activity activity) {}
    @Override public void onActivityStopped(Activity activity) {}
    @Override public void onActivitySaveInstanceState(Activity activity, Bundle state) {}
    @Override public void onActivityDestroyed(Activity activity) {}

    @Override public Cursor query(Uri uri, String[] columns, String where, String[] values, String order) { return null; }
    @Override public String getType(Uri uri) { return null; }
    @Override public Uri insert(Uri uri, ContentValues values) { return null; }
    @Override public int delete(Uri uri, String where, String[] values) { return 0; }
    @Override public int update(Uri uri, ContentValues values, String where, String[] args) { return 0; }
}
