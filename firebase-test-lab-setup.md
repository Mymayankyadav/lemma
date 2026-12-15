# Turn on Firebase Test Lab for Lemma's device tests

Goal: Control runs the Android device test APKs on Google's emulators, without GitHub.
Time: about 15 minutes, on a phone or a computer. Cost: free on the Spark plan (10 virtual-device runs a day).

## 1. Choose the project

Make a **new** Firebase project just for tests, so that nothing touches the project your production push notifications (FCM) run on.

1. Open https://console.firebase.google.com and sign in with your Google account.
2. Tap **Create a project**. Name it `lemma-testlab`. Leave Google Analytics **off**, then tap **Create project**.
3. Keep the free **Spark** plan, so no card is needed.

## 2. Turn on the two Test Lab APIs

1. Open https://console.cloud.google.com/apis/library and choose the project **lemma-testlab** at the top.
2. Search **Cloud Testing API**, open it and tap **Enable**.
3. Search **Cloud Tool Results API**, open it and tap **Enable**.

## 3. Make a service account that can only run tests

1. Open https://console.cloud.google.com/iam-admin/serviceaccounts (project **lemma-testlab**).
2. Tap **Create service account**. Name it `testlab-runner`, then tap **Create and continue**.
3. Add these roles, then tap **Done**:
   - **Firebase Test Lab Admin**
   - **Storage Admin** (for the test results bucket in this project only)
4. Open `testlab-runner`, go to **Keys**, tap **Add key**, choose **Create new key**, then **JSON**. A `.json` file downloads.

Keep that file private. Never paste it into a chat, a GitHub page or a doc.

## 4. Give the key to this Claude session's environment

1. In the Claude app, open this session, then the cloud environment menu in the title bar, then **Edit**.
2. Under **Environment variables**, add:
   - Name: `GCP_TESTLAB_KEY`
   - Value: the whole content of the `.json` file. Open it, select all, copy and paste. Line breaks are fine.
3. Add a second variable:
   - Name: `GCP_TESTLAB_PROJECT`
   - Value: `lemma-testlab`, or the project ID Firebase showed, if it added a suffix
4. If the environment has a **Network** section with allowed hosts, add `testing.googleapis.com`, `toolresults.googleapis.com`, `storage.googleapis.com` and `oauth2.googleapis.com`.
5. Save. The variables reach the session the next time it starts or resumes.

## 5. Tell Control

Send "Test Lab is on". Control then:
- signs gcloud in with the key, and never prints it;
- runs one small test APK to check that it works;
- tells you whether the tests that need the local fixture website need a change for Test Lab;
- from then on, runs device tests on Test Lab before anything is pushed to GitHub.

If gcloud reports a missing permission, Control names the exact role to add, and you add it in step 3.

## Undo

Delete the key in step 3, or delete the whole `lemma-testlab` project. Neither affects your production Firebase project.
