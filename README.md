# UGVLE Manager

UGVLE Manager is a browser-based academic planner for UCSC students. The website opens in a browser with no desktop or mobile app install. Automatic Moodle capture requires the optional Chrome companion extension.

## Browser-only use

The website provides a dashboard, assignments and deadlines, a weekly timetable, and reminders for saved information.

The companion Chrome extension reads selected visible information from Moodle pages you open while signed in. It does not use Moodle APIs and never reads your Moodle password, cookies or browser storage. It keeps the captured information in Chrome's local extension storage and syncs it to the hosted dashboard.

## Set up Moodle capture

1. In Chrome, open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select this project's `extension` folder.
2. Open the extension settings and click **Generate key**. Copy the key into your Render service's **Environment** as `EXTENSION_SYNC_KEY`, then save and redeploy. Keep the key private.
3. Return to extension settings, choose **Save and connect**, then **Test connection**.
4. Open course, assignment, quiz, calendar and announcement pages in Moodle. The extension captures visible details; the popup has **Capture this Moodle page** and **Sync saved captures** buttons.

The extension stores a local backup in that Chrome profile and re-sends all captured items when a page is captured, Chrome starts, or you press **Sync saved captures**. Render's free service uses temporary server storage, so the dashboard may be empty after a restart until the extension syncs again. Browser reminders can run only while Chrome is open. This setup costs nothing for the Render free instance, subject to Render's current free-tier limits.

## Hosting on Render

Students need the public HTTPS website URL and the Chrome extension. To deploy this project, push it to a private GitHub repository, then in Render choose **New → Blueprint**, connect that repository, and deploy the `render.yaml` blueprint. Render prompts you to set `APP_USERNAME` and `APP_PASSWORD`; choose private credentials and keep them secret. The blueprint configures the Docker build and Singapore region.

The blueprint uses Render's free service plan and temporary `/tmp` storage. For long-term retention without a paid database, rely on the Chrome extension's local backup and sync again after a restart. Render documents [Blueprint setup](https://render.com/docs/infrastructure-as-code) and [free service limits](https://render.com/docs/free).

After the first successful deploy, open the `onrender.com` URL. The browser will ask for the app username and password. Share that URL with intended users. The Render free service may sleep while idle; the first request after sleep can take longer. Server reminders are not reliable while it sleeps, so use the extension's local reminders for a no-cost setup.

## Local development

Local setup is only for someone developing or hosting the app; students do not need to do this. It requires Python 3.11 or newer:

```bat
py -m venv .venv
.venv\Scripts\activate
python -m pip install -r requirements.txt
copy .env.example .env
python app.py
```

Then open `http://127.0.0.1:5000` in a browser. This local development instance is available only while the server is running on that computer; for normal browser-only student access, deploy it to a cloud host and share its HTTPS URL.

## Notifications

Email reminders require SMTP configuration on the server. Browser push requires HTTPS, VAPID keys and the user's permission in the browser. Push permission is optional; the website itself remains usable without it.

## Data and privacy

- Planner data is stored in the app server's database.
- The app does not connect to Moodle or collect Moodle credentials.
- Only capture academic information you want saved in the planner.
- Protect the server credentials, database backups and notification secrets.

