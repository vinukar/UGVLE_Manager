# UGVLE Manager

UGVLE Manager is a browser-based academic planner for UCSC students. Students use it by opening the website in a browser; they do not need to install a desktop app, mobile app, PWA, or browser extension.

## Browser-only use

The website provides a dashboard, manually entered assignments and deadlines, a weekly timetable, and reminders for information saved in the planner. Open Moodle in another browser tab, check your course pages, then add the important items in UGVLE Manager.

This version does not sign in to Moodle, read Moodle pages, or use Moodle APIs. It never asks for your Moodle password. Automatic Moodle import is intentionally unavailable because a browser-only website cannot access your private Moodle session. The app server can send configured reminders after you add an item.

## Hosting on Render

Students need only the public HTTPS website URL. To deploy this project, push it to a private GitHub repository, then in Render choose **New → Blueprint**, connect that repository, and deploy the `render.yaml` blueprint. Render prompts you to set `APP_USERNAME` and `APP_PASSWORD`; choose private credentials and keep them secret. The blueprint configures the Docker build, Singapore region, HTTPS web service and a persistent disk mounted at `/data` for the SQLite database.

Render requires a paid web service for persistent disks. Do not remove the disk or point `DATABASE_PATH` outside `/data`, or planner data may be lost on redeploy/restart. Check Render's current [pricing](https://render.com/pricing) before deploying. Render documents its [Blueprint setup](https://render.com/docs/infrastructure-as-code), [Docker deployments](https://render.com/docs/docker) and [persistent disks](https://render.com/docs/disks).

After the first successful deploy, open the `onrender.com` URL. The browser will ask for the app username and password. Share that URL with students; share credentials only with intended users. Email and browser push reminders are optional and require administrator configuration. SQLite and the built-in scheduler are intended for a single app process.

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
- Only enter Moodle links and academic information you want saved in the planner.
- Protect the server credentials, database backups and notification secrets.

