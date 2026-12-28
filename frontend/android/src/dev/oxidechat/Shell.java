package dev.oxidechat;

import android.app.Activity;
import android.app.Application;
import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.view.View;
import android.view.ViewGroup;
import com.longbridge.nsh.NshView;
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;

/**
 * Gives `lib/shell.ts` what NSH offers it on the desktop only: writing the interface to run next, and starting it.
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
        File updates = new File(activity.getFilesDir(), "nsh/" + activity.getPackageName() + "/updates");
        view.handle("shell.run", (code, reply) -> {
            try {
                place(updates, (String) code);
                reply.resolve(null);
                view.post(() -> view.loadAssetBundle("nsh"));
            } catch (IOException | IllegalArgumentException error) {
                reply.reject(error.toString());
            }
        });
    }

    private static void place(File updates, String code) throws IOException {
        if (code == null) {
            for (String name : new String[] {"next.nshpkg", "next.part", "trying.nshpkg", "current.nshpkg"}) {
                Files.deleteIfExists(new File(updates, name).toPath());
            }
            return;
        }
        updates.mkdirs();
        File part = new File(updates, "next.part");
        Files.write(part.toPath(), Base64.decode(code, Base64.DEFAULT));
        Files.move(part.toPath(), new File(updates, "next.nshpkg").toPath(),
                StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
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
