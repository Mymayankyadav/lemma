package io.github.mymayankyadav.lemma;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;
import java.util.UUID;
import java.util.Set;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONArray;
import org.json.JSONObject;

/** Explicit opt-in, owner-bound encrypted queue for structured observations. */
public final class MoneyIntake {
    private MoneyIntake() {}
    private static final String NAME="lemma.money.intake", KEY="lemma.money.intake.v1";
    private static SharedPreferences prefs(Context context) { return context.getSharedPreferences(NAME,Context.MODE_PRIVATE); }
    private static long consentGeneration=0;
    public static final class Consent {
        final String owner,source;
        final long generation;
        private Consent(String owner,String source,long generation) { this.owner=owner; this.source=source; this.generation=generation; }
    }
    public static synchronized void clear(Context context) {
        consentGeneration++;
        prefs(context).edit().clear().apply();
    }

    private static boolean sessionMatches(Context context,String owner) {
        SessionStore.Session session=SessionStore.load(context);
        return owner!=null && !owner.isEmpty() && session!=null && owner.equals(session.ownerId);
    }
    private static boolean sourceEnabled(SharedPreferences prefs,String source) {
        if("sms".equals(source)) return prefs.getBoolean("sms",false);
        if("notification".equals(source)) return prefs.getBoolean("notifications",false);
        return false;
    }
    public static synchronized void enable(Context context,String owner,boolean sms,boolean notifications) {
        if(!sessionMatches(context,owner)) throw new SecurityException("Sign in before enabling Money intake");
        SharedPreferences settings=prefs(context);
        JSONArray rows=owner.equals(settings.getString("owner",""))?read(settings,owner):new JSONArray();
        JSONArray kept=new JSONArray();
        for(int index=0;index<rows.length();index++) {
            JSONObject row=rows.optJSONObject(index);
            if(row==null) continue;
            String source=row.optString("source");
            if((sms && "sms".equals(source)) || (notifications && "notification".equals(source))) kept.put(row);
        }
        SharedPreferences.Editor editor=settings.edit().putString("owner",owner).putBoolean("sms",sms).putBoolean("notifications",notifications);
        seal(editor,kept,owner);
        if(!sessionMatches(context,owner)) throw new SecurityException("Account changed");
        editor.apply();
        consentGeneration++;
    }
    public static synchronized Consent capture(Context context,String source) {
        SharedPreferences settings=prefs(context);
        String owner=settings.getString("owner","");
        return sourceEnabled(settings,source) && sessionMatches(context,owner) ? new Consent(owner,source,consentGeneration) : null;
    }
    public static String enabledOwner(Context context,String source) {
        Consent consent=capture(context,source);
        return consent==null?null:consent.owner;
    }
    public static synchronized boolean currentConsent(Context context,Consent consent) {
        return consent!=null && consent.generation==consentGeneration && consent.owner.equals(enabledOwner(context,consent.source));
    }

    private static SecretKey secret() throws Exception {
        KeyStore store=KeyStore.getInstance("AndroidKeyStore"); store.load(null);
        if(store.containsAlias(KEY)) return ((KeyStore.SecretKeyEntry)store.getEntry(KEY,null)).getSecretKey();
        KeyGenerator generator=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build());
        return generator.generateKey();
    }
    private static byte[] ownerTag(String owner) { return ("money-intake:"+owner).getBytes(StandardCharsets.UTF_8); }
    private static JSONArray read(SharedPreferences settings,String owner) {
        String iv=settings.getString("iv",null),data=settings.getString("data",null);
        if(iv==null || data==null) return new JSONArray();
        try {
            Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE,secret(),new GCMParameterSpec(128,Base64.decode(iv,Base64.NO_WRAP)));
            cipher.updateAAD(ownerTag(owner));
            return new JSONArray(new String(cipher.doFinal(Base64.decode(data,Base64.NO_WRAP)),StandardCharsets.UTF_8));
        } catch(Exception unreadable) { return new JSONArray(); }
    }
    private static void seal(SharedPreferences.Editor editor,JSONArray rows,String owner) {
        if(rows.length()==0) { editor.remove("iv").remove("data"); return; }
        try {
            Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE,secret());
            cipher.updateAAD(ownerTag(owner));
            byte[] data=cipher.doFinal(rows.toString().getBytes(StandardCharsets.UTF_8));
            editor.putString("iv",Base64.encodeToString(cipher.getIV(),Base64.NO_WRAP)).putString("data",Base64.encodeToString(data,Base64.NO_WRAP));
        } catch(Exception failed) { throw new IllegalStateException("Money observation could not be encrypted"); }
    }
    private static boolean queueOwnedBy(Context context,SharedPreferences settings,String owner) {
        return sessionMatches(context,owner) && owner.equals(settings.getString("owner",""));
    }
    private static void writeOwned(Context context,SharedPreferences settings,JSONArray rows,String owner) {
        SharedPreferences.Editor editor=settings.edit();
        seal(editor,rows,owner);
        if(queueOwnedBy(context,settings,owner)) editor.apply();
    }
    public static synchronized void receive(Context context,Consent consent,String sender,String raw,long at) {
        if(!currentConsent(context,consent)) return;
        String owner=consent.owner;
        SharedPreferences settings=prefs(context);
        MoneyMessageParser.Alert alert=MoneyMessageParser.parse(consent.source,sender,raw,at);
        if(alert==null) return;
        try {
            JSONArray rows=read(settings,owner);
            List<JSONObject> kept=new ArrayList<>();
            long cutoff=System.currentTimeMillis()-90L*86400000;
            if(at<cutoff) return;
            for(int index=0;index<rows.length();index++) {
                JSONObject row=rows.optJSONObject(index);
                if(row==null || row.optLong("at")<cutoff || !sourceEnabled(settings,row.optString("source"))) continue;
                if(alert.bodyHash.equals(row.optString("bodyHash"))) return;
                kept.add(row);
            }
            SimpleDateFormat format=new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",Locale.ROOT);
            format.setTimeZone(TimeZone.getTimeZone("UTC"));
            JSONObject row=new JSONObject().put("id",UUID.randomUUID().toString()).put("source",alert.source).put("sender",alert.sender)
                .put("amountMinor",alert.amountMinor).put("currency","INR").put("at",at).put("occurredAt",format.format(new Date(at)))
                .put("accountMask",alert.accountMask==null?JSONObject.NULL:alert.accountMask).put("reference",alert.reference==null?JSONObject.NULL:alert.reference)
                .put("merchantText",alert.merchantText).put("bodyHash",alert.bodyHash).put("templateVersion","in-bank-v1");
            kept.add(row);
            kept.sort(Comparator.comparingLong(observation -> observation.optLong("at")));
            JSONArray ordered=new JSONArray();
            for(int index=Math.max(0,kept.size()-500);index<kept.size();index++) ordered.put(kept.get(index));
            writeOwned(context,settings,ordered,owner);
            if(queueOwnedBy(context,settings,owner)) LemmaNativePlugin.signal("moneyObservation");
        } catch(Exception ignored) { /* No raw text or sensitive error is logged. */ }
    }
    public static synchronized JSONArray pending(Context context,String owner) {
        SharedPreferences settings=prefs(context);
        if(!queueOwnedBy(context,settings,owner)) return new JSONArray();
        JSONArray rows=read(settings,owner),out=new JSONArray(),kept=new JSONArray();
        long cutoff=System.currentTimeMillis()-90L*86400000;
        for(int index=0;index<rows.length();index++) {
            JSONObject row=rows.optJSONObject(index);
            if(row==null || row.optLong("at")<cutoff || !sourceEnabled(settings,row.optString("source"))) continue;
            kept.put(row);
            if(out.length()<50) try {
                JSONObject copy=new JSONObject(row.toString()); copy.remove("at"); out.put(copy);
            } catch(Exception ignored) { /* Skip unreadable queue rows. */ }
        }
        if(kept.length()!=rows.length()) writeOwned(context,settings,kept,owner);
        return queueOwnedBy(context,settings,owner) ? out : new JSONArray();
    }
    public static synchronized void acknowledge(Context context,String owner,Set<String> ids) {
        SharedPreferences settings=prefs(context);
        if(!queueOwnedBy(context,settings,owner)) throw new SecurityException("Account changed");
        JSONArray rows=read(settings,owner),kept=new JSONArray();
        for(int index=0;index<rows.length();index++) {
            JSONObject row=rows.optJSONObject(index);
            if(row!=null && !ids.contains(row.optString("id"))) kept.put(row);
        }
        writeOwned(context,settings,kept,owner);
    }
}
