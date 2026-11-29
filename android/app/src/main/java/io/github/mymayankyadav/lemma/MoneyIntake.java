package io.github.mymayankyadav.lemma;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.text.SimpleDateFormat;
import java.util.Date;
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

/** Explicit opt-in, owner-bound encrypted queue. Observations never create payments or ledger facts here. */
public final class MoneyIntake {
    private MoneyIntake() {}
    private static final String NAME="lemma.money.intake", KEY="lemma.money.intake.v1";
    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences(NAME,Context.MODE_PRIVATE); }
    public static synchronized void clear(Context c) { prefs(c).edit().clear().apply(); }
    public static synchronized void enable(Context c,String owner,boolean sms,boolean notifications) {
        SessionStore.Session session=SessionStore.load(c);
        if(session==null || !session.ownerId.equals(owner)) throw new SecurityException("Sign in before enabling money intake");
        if(!owner.equals(prefs(c).getString("owner",""))) clear(c);
        prefs(c).edit().putString("owner",owner).putBoolean("sms",sms).putBoolean("notifications",notifications).apply();
        if(!sms && !notifications) write(c,new JSONArray());
    }
    public static boolean enabled(Context c,String source) {
        SessionStore.Session session=SessionStore.load(c);
        return session!=null && !session.ownerId.isEmpty() && session.ownerId.equals(prefs(c).getString("owner",""))
            && prefs(c).getBoolean("sms".equals(source)?"sms":"notifications",false);
    }
    private static SecretKey secret() throws Exception {
        KeyStore store=KeyStore.getInstance("AndroidKeyStore"); store.load(null);
        if(store.containsAlias(KEY)) return ((KeyStore.SecretKeyEntry)store.getEntry(KEY,null)).getSecretKey();
        KeyGenerator gen=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(KEY,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build());
        return gen.generateKey();
    }
    private static JSONArray read(Context c) {
        String iv=prefs(c).getString("iv",null),data=prefs(c).getString("data",null);
        if(iv==null || data==null) return new JSONArray();
        try {
            Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE,secret(),new GCMParameterSpec(128,Base64.decode(iv,Base64.NO_WRAP)));
            return new JSONArray(new String(cipher.doFinal(Base64.decode(data,Base64.NO_WRAP)),StandardCharsets.UTF_8));
        } catch(Exception unreadable) { return new JSONArray(); }
    }
    private static void write(Context c,JSONArray rows) {
        try {
            Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding"); cipher.init(Cipher.ENCRYPT_MODE,secret());
            byte[] data=cipher.doFinal(rows.toString().getBytes(StandardCharsets.UTF_8));
            prefs(c).edit().putString("iv",Base64.encodeToString(cipher.getIV(),Base64.NO_WRAP)).putString("data",Base64.encodeToString(data,Base64.NO_WRAP)).apply();
        } catch(Exception failed) { throw new IllegalStateException("Money observation could not be encrypted"); }
    }
    public static synchronized void receive(Context c,String source,String sender,String raw,long at) {
        receive(c,source,sender,raw,at,null);
    }
    public static synchronized void receive(Context c,String source,String sender,String raw,long at,String expectedOwner) {
        SessionStore.Session current=SessionStore.load(c);
        if(expectedOwner!=null && (current==null || !expectedOwner.equals(current.ownerId))) return;
        if(!enabled(c,source)) return;
        MoneyMessageParser.Alert alert=MoneyMessageParser.parse(source,sender,raw,at);
        if(alert==null) return;
        try {
            JSONArray rows=read(c), kept=new JSONArray();
            for(int i=0;i<rows.length();i++) {
                JSONObject row=rows.optJSONObject(i); if(row==null) continue;
                if(alert.bodyHash.equals(row.optString("bodyHash"))) return;
                if(row.optLong("at")>=System.currentTimeMillis()-90L*86400000) kept.put(row);
            }
            while(kept.length()>499) kept.remove(0);
            SimpleDateFormat format=new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",Locale.ROOT); format.setTimeZone(TimeZone.getTimeZone("UTC"));
            JSONObject row=new JSONObject().put("id",UUID.randomUUID().toString()).put("source",alert.source).put("sender",alert.sender)
                .put("amountMinor",alert.amountMinor).put("currency","INR").put("at",at).put("occurredAt",format.format(new Date(at)))
                .put("accountMask",alert.accountMask==null?JSONObject.NULL:alert.accountMask).put("reference",alert.reference==null?JSONObject.NULL:alert.reference)
                .put("merchantText",alert.merchantText).put("bodyHash",alert.bodyHash).put("templateVersion","in-bank-v1");
            kept.put(row); write(c,kept); LemmaNativePlugin.signal("moneyObservation");
        } catch(Exception ignored) { /* No raw text or sensitive error is logged. */ }
    }
    public static synchronized JSONArray pending(Context c) {
        if(!enabled(c,"sms") && !enabled(c,"notification")) return new JSONArray();
        JSONArray rows=read(c),out=new JSONArray(),kept=new JSONArray();
        for(int i=0;i<rows.length();i++) {
            JSONObject row=rows.optJSONObject(i); if(row==null) continue;
            if(row.optLong("at")<System.currentTimeMillis()-90L*86400000) continue;
            kept.put(row);
            if(out.length()<50) try { JSONObject copy=new JSONObject(row.toString()); copy.remove("at"); out.put(copy); } catch(Exception ignored) { }
        }
        if(kept.length()!=rows.length()) write(c,kept);
        return out;
    }
    public static synchronized void acknowledge(Context c,Set<String> ids) {
        JSONArray rows=read(c),kept=new JSONArray();
        for(int i=0;i<rows.length();i++) { JSONObject row=rows.optJSONObject(i); if(row!=null && !ids.contains(row.optString("id"))) kept.put(row); }
        write(c,kept);
    }
}
