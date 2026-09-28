# Firebase Security Configuration

## API Key Exposure - Security Assessment

### Status: ✅ ACCEPTABLE

The Firebase configuration in `frontend/shared/js/firebase-config.js` is **intentionally public**. Firebase API keys are designed to be exposed in client-side code. Security is enforced through Firebase Security Rules, not API key secrecy.

## Security Architecture

### Why Firebase API Keys Are Public

Firebase uses a different security model than traditional APIs:

1. **API Key ≠ Secret**: The API key identifies your project, not authenticates users
2. **Authentication Required**: Users must sign in (email/password or Google OAuth) before accessing data
3. **Security Rules Enforce Access**: Firebase Realtime Database Rules determine who can read/write what data
4. **Domain Restriction**: Firebase allows you to restrict API key usage to specific domains

### Current Security Measures

✅ **Implemented:**
- Firebase Authentication required for all data access
- Server-side token verification via `FIREBASE_ADMIN_READY`
- Admin-only endpoints protected by `requireAdmin` middleware
- User data isolated by `uid` in database paths
- Credentials encrypted before storage (AES-256-GCM)

⚠️ **Recommended:**

1. **Enable API Key Restrictions in Google Cloud Console:**
   ```
   Go to: https://console.cloud.google.com/apis/credentials
   Restrict key to:
   - HTTP referrers: netcdfstudio.soumalya.in, *.soumalya.in
   - APIs: Firebase Realtime Database, Firebase Authentication
   ```

2. **Set Up Firebase Realtime Database Rules:**
   ```json
   {
     "rules": {
       "profiles": {
         "$uid": {
           ".read": "$uid === auth.uid",
           ".write": "$uid === auth.uid"
         }
       },
       "jobs": {
         "$uid": {
           ".read": "$uid === auth.uid",
           ".write": "$uid === auth.uid"
         }
       },
       "datasets": {
         "$uid": {
           ".read": "$uid === auth.uid",
           ".write": "$uid === auth.uid"
         }
       },
       "regions": {
         "$uid": {
           ".read": "$uid === auth.uid",
           ".write": "$uid === auth.uid"
         }
       },
       "membershipRequests": {
         ".read": "auth.token.email_verified === true && root.child('admins').child(auth.token.email.replace('.', ',')).exists()",
         ".write": false
       },
       "admins": {
         ".read": false,
         ".write": false
       },
       "settings": {
         ".read": true,
         ".write": false
       }
     }
   }
   ```

3. **Enable App Check (Optional - Stronger Security):**
   ```bash
   # Prevents API key abuse from unauthorized apps
   # Requires domain verification
   ```

## Realtime Database Structure

```
mynetcdf-default-rtdb/
├── profiles/{uid}           # User profiles - owner access only
├── jobs/{uid}/{jobId}       # Job metadata - owner access only
├── datasets/{uid}/{id}      # Dataset metadata - owner access only
├── regions/{uid}/{id}       # Saved regions - owner access only
├── membershipRequests/{id}  # Membership requests - admin read only
├── admins/{email}           # Admin whitelist - no read/write
└── settings/                # Global settings - public read, no write
```

## Verification Checklist

Run these checks to verify security posture:

```bash
# 1. Test unauthenticated access (should fail)
curl https://mynetcdf-default-rtdb.firebaseio.com/profiles/test.json

# 2. Test authenticated access from wrong user
# Should return null/permission denied
curl -H "Authorization: Bearer <user_token>" \
  https://mynetcdf-default-rtdb.firebaseio.com/profiles/other_user.json

# 3. Verify API key restrictions
# Should fail from unauthorized domain
curl -H "Origin: https://evil-site.com" \
  "https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=AIzaSyCt9jDlnQIe9n5ofFaNzxzHE6kakib1xaM"
```

## Action Items

### High Priority
- [ ] Enable API key domain restrictions in Google Cloud Console
- [ ] Verify Firebase Realtime Database Rules are configured correctly
- [ ] Test that unauthenticated requests are rejected

### Medium Priority
- [ ] Enable Firebase App Check for additional security
- [ ] Set up monitoring for unusual API key usage
- [ ] Document the security rule update process

### Low Priority
- [ ] Consider using Firebase emulator for local development
- [ ] Set up automated security rules testing

## References

- [Firebase Security Rules](https://firebase.google.com/docs/rules)
- [Firebase API Key Best Practices](https://firebase.google.com/docs/projects/api-keys)
- [Firebase App Check](https://firebase.google.com/docs/app-check)
