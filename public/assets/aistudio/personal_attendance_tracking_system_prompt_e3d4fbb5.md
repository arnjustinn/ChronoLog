# Personal Attendance Tracking System

Build a complete, functional, modern web-based Personal Attendance
Tracking System using PHP, MySQL, JavaScript, HTML, and CSS.

The application will be used to monitor personal attendance, working
hours, overtime, undertime, late minutes, and payroll cutoff summaries.

The system must also integrate with an existing external attendance
website, allowing automatic retrieval of attendance Excel files without
manually downloading and uploading them.

The application must be fully functional, not just a static UI
prototype.

------------------------------------------------------------------------

# 1. Authentication System

Create an interactive login and signup system.

## Features

-   Username and password registration.
-   Secure login and logout.
-   Password hashing using PHP `password_hash()`.
-   Password verification using `password_verify()`.
-   Session-based authentication.
-   Password reset functionality.
-   Change username and password.
-   Input validation.
-   Protection against SQL injection.
-   CSRF protection.
-   Clear authentication error messages.

## Account restrictions

-   This is a personal attendance application.
-   Only one personal user account is required.
-   The user's Attendance Tracker credentials must be completely
    separate from their CFS credentials.
-   All internal pages must require authentication.

------------------------------------------------------------------------

# 2. Main Navigation

Create a modern, collapsible sidebar navigation.

## Navigation items

1.  Dashboard
2.  Attendance Records
3.  Attendance Processor
4.  CFS Integration
5.  Cutoff Reports
6.  Calendar
7.  Settings
8.  My Account
9.  Logout

## Requirements

-   Expandable and collapsible sidebar.
-   Highlight the currently active page.
-   Use appropriate icons.
-   Smooth navigation transitions.
-   Responsive design.
-   Maintain sidebar preferences between page navigation.
-   Include a mobile-friendly navigation layout.

------------------------------------------------------------------------

# 3. Dashboard

Create a professional attendance overview dashboard.

## Summary cards

Display: - Total Days Present. - Total Working Hours. - Total
Overtime. - Total Undertime. - Total Late Minutes. - Current Payroll
Cutoff.

## Dashboard sections

**Recent Attendance**

Display recent attendance records with: - Date. - Time In. - Time Out. -
Total Hours. - Overtime. - Undertime. - Attendance Status.

**Attendance Analytics**

Include: - Working hours chart. - Overtime trends. - Undertime trends. -
Attendance consistency. - Monthly attendance summary.

**Quick Actions**

Provide shortcuts for: - Add Attendance. - Process Attendance. -
Retrieve Attendance from CFS. - View Current Cutoff. - Generate Reports.

All dashboard values must come from actual database records.

------------------------------------------------------------------------

# 4. Attendance Processor

This is one of the most important modules.

Create a centralized attendance processing interface that supports three
input methods.

## Input methods

1.  Manual attendance entry.
2.  Excel or CSV file upload.
3.  Pasting raw attendance timestamps.

## Processing workflow

The system must:

1.  Read attendance timestamps.
2.  Validate the input data.
3.  Arrange timestamps chronologically.
4.  Identify the correct Time In and Time Out.
5.  Group logs according to work date.
6.  Detect overnight shifts.
7.  Identify missing or incomplete logs.
8.  Calculate working hours.
9.  Calculate overtime.
10. Calculate undertime.
11. Calculate late minutes.
12. Display a preview before saving.

## Overnight attendance detection

The system must correctly distinguish between overnight Time Out and the
next day's Time In.

Example raw logs:

-   November 29, 2026, 10:20 AM.
-   November 30, 2026, 3:02 AM.
-   November 30, 2026, 8:02 AM.
-   November 30, 2026, 9:02 PM.
-   November 30, 2026, 9:05 PM.

Expected output:

  Work Date     Time In    Time Out
  ------------- ---------- ----------
  November 29   10:20 AM   3:02 AM
  November 30   8:02 AM    9:05 PM

Important rules: - Do not automatically assign all timestamps after
midnight to the new work date. - Consider the configured work
schedule. - Identify overnight shifts based on reasonable time
intervals. - Allow manual correction when the system cannot confidently
determine the correct pairing. - Prevent duplicate attendance records. -
Preserve original raw timestamps for verification.

## Processing interface

Include: - Manual Entry. - Upload Excel. - Paste Raw Logs. - Import from
CFS. - Process Attendance. - Preview Results. - Processing Warnings. -
Save Records. - Clear Input.

Do not save processed attendance until the user confirms the preview.

------------------------------------------------------------------------

# 5. CFS Automatic Attendance Retrieval

Create an integration with the existing CFS attendance portal.

**CFS URL:**\
https://r2groupcfs.ph/attendance/inout

The purpose is to automatically retrieve the Excel attendance report
from CFS and send it directly to the Attendance Processor.

The user should not need to manually download and upload the Excel file.

## 5.1 CFS Integration Settings

Create a dedicated CFS Integration page under Settings or the main
navigation.

Allow the user to configure: - CFS Username. - CFS Password. - Bio ID. -
Connection Status. - Last Successful Retrieval. - Last Retrieval Status.

Provide these buttons: - Save CFS Account. - Test Connection. - Update
Credentials. - Disconnect CFS Account.

### Account separation

The CFS account is completely separate from the Attendance Tracker
account.

Do not use the Attendance Tracker username and password to authenticate
with CFS.

### Credential security

-   Never store CFS passwords as plain text.
-   Encrypt stored credentials using secure server-side encryption.
-   Keep encryption keys outside the public web directory.
-   Never expose credentials in frontend JavaScript.
-   Never display saved passwords.
-   Allow the user to disconnect the CFS account.

## 5.2 Automatic Excel Retrieval

Create an interface inside the Attendance Processor called "Import from
CFS".

Required fields: - Bio ID. - Start Date. - End Date.

Provide a button labeled "Fetch Attendance".

### Expected automation workflow

1.  User opens the Attendance Processor.
2.  User selects Import from CFS.
3.  The system retrieves the saved CFS credentials.
4.  The system authenticates with the CFS website.
5.  Navigate to the attendance in/out page.
6.  Enter the provided Bio ID.
7.  Enter the selected date or date range.
8.  Click the Excel button.
9.  Wait for the Excel file to finish generating and downloading.
10. Retrieve the downloaded Excel file on the server.
11. Parse the Excel contents.
12. Forward the extracted timestamps to the Attendance Processor.
13. Automatically process the attendance records.
14. Display a preview.
15. Allow the user to confirm and save the records.

### Browser automation

First inspect how the CFS website works.

Determine whether it uses: - Traditional form submissions. -
JavaScript-based forms. - Authenticated HTTP requests. -
Browser-generated Excel downloads.

Choose the appropriate integration method.

Use PHP and an appropriate browser automation tool such as Playwright
when actual browser interaction is required.

If using Playwright, keep the automation service separate from the PHP
application and communicate through a secure internal interface.

Do not assume that the Excel button has a publicly accessible download
URL.

Do not bypass CAPTCHA, MFA, access restrictions, or other security
controls.

If automatic authentication is not supported, provide a secure manual
authentication fallback.

## 5.3 Retrieval Interface

Display the following information: - Connection status. - Retrieval
progress. - Selected Bio ID. - Selected date range. - Download status. -
Number of extracted timestamps. - Number of processed attendance
records. - Duplicate records detected. - Processing warnings.

Use clear success and error notifications.

### Error handling

Handle: - Invalid credentials. - Expired CFS sessions. - Failed
authentication. - Missing Bio ID. - Invalid date range. - Failed Excel
download. - Empty Excel file. - Invalid Excel format. - Duplicate
attendance records. - Network connection errors.

### Important

Never automatically save attendance records immediately after
downloading.

Always display the processed preview and require user confirmation.

Keep the original downloaded Excel file available for reference.

------------------------------------------------------------------------

# 6. Attendance Records

Create a complete attendance management page.

## Table columns

  Column        Description
  ------------- --------------------------
  Date          Work date
  Time In       Actual clock-in
  Time Out      Actual clock-out
  Total Hours   Calculated working hours
  Overtime      Valid overtime
  Undertime     Missing working hours
  Late          Late minutes
  Status        Attendance status

## Features

-   Search attendance.
-   Filter by date.
-   Filter by cutoff.
-   Sort by date.
-   Manually add attendance.
-   Edit attendance.
-   Delete attendance with confirmation.
-   View attendance details.
-   Identify records imported from CFS.
-   Identify manually entered records.

Allow recalculation when a record is edited.

------------------------------------------------------------------------

# 7. Work Schedule and Attendance Calculations

Use the following default work schedule.

  Setting                  Default
  ------------------------ ----------
  Regular Time In          10:30 AM
  Regular Time Out         9:00 PM
  Lunch Start              12:00 PM
  Lunch End                1:00 PM
  Unpaid Break             1 hour
  Required Working Hours   8 hours

Make all schedule settings configurable.

## 7.1 Regular Working Hours

Calculate actual working hours by subtracting unpaid breaks.

Do not count unpaid lunch periods as working hours.

## 7.2 Overtime Rules

Implement the following rules:

-   Overtime before the regular schedule is valid when at least 2 hours
    are rendered.
-   Overtime after the regular schedule is valid when at least 2 hours
    are rendered.
-   Rest-day overtime has an expected maximum of 8 hours.
-   Display actual rest-day hours even when below 8 hours.
-   Do not count invalid overtime as approved overtime.

Do not double-count hours.

## 7.3 Late and Undertime

Automatically calculate: - Late minutes. - Early time-out. - Total
undertime. - Actual working hours. - Valid overtime.

Make sure overnight attendance is handled correctly.

## 7.4 Calculation Accuracy

Use one centralized calculation engine for all modules.

The dashboard, attendance records, cutoff reports, and exported files
must use the same calculation logic.

------------------------------------------------------------------------

# 8. Payroll Cutoff Management

Automatically divide attendance into two cutoff periods.

### First Cutoff

1st to 15th of the month.

### Second Cutoff

16th to the last day of the month.

## Cutoff summary

Display: - Total Days Present. - Total Working Hours. - Total
Overtime. - Total Undertime. - Total Late Minutes. - Total Rest-Day
Work. - Incomplete Attendance.

Allow navigation between: - Current Cutoff. - Previous Cutoff. - Next
Cutoff. - Previous Months.

Automatically assign attendance records to their correct cutoff based on
the work date.

------------------------------------------------------------------------

# 9. Cutoff Reports

Create a dedicated reporting module.

## Features

-   View cutoff summaries.
-   Compare cutoff periods.
-   View daily attendance breakdown.
-   View overtime breakdown.
-   View undertime breakdown.
-   View attendance history.

## Export options

-   Excel.
-   PDF.
-   Print.

All exported reports must reflect the actual attendance records and
calculation rules.

------------------------------------------------------------------------

# 10. Attendance Calendar

Create a monthly attendance calendar.

Use different visual indicators for: - Present. - Absent. - Rest Day. -
Late. - Incomplete Attendance.

Clicking a date should display its attendance details.

Include previous month and next month navigation.

------------------------------------------------------------------------

# 11. Settings

Create a settings page with organized sections.

## Appearance

-   Dark Mode.
-   Light Mode.
-   Theme toggle.
-   Save theme preference.

## Work Schedule

-   Regular Time In.
-   Regular Time Out.
-   Lunch Break Start.
-   Lunch Break End.
-   Required Working Hours.
-   Rest Days.

## Overtime Settings

-   Minimum qualifying overtime.
-   Before-schedule overtime.
-   After-schedule overtime.
-   Rest-day overtime rules.

## Cutoff Settings

-   First cutoff.
-   Second cutoff.
-   Automatic cutoff assignment.

## CFS Integration

-   CFS Username.
-   CFS Password.
-   Bio ID.
-   Connection status.
-   Test connection.
-   Update credentials.
-   Disconnect account.

## Account Settings

-   Change username.
-   Change password.
-   Reset password.
-   Logout.

------------------------------------------------------------------------

# 12. Database Design

Use MySQL with properly structured relational tables.

Suggested tables:

### users

Stores Attendance Tracker account information.

### attendance_records

Stores processed attendance records.

### raw_attendance_logs

Stores original imported timestamps.

### work_schedules

Stores configured work schedules.

### cutoff_periods

Stores payroll cutoff information.

### user_settings

Stores appearance and application preferences.

### cfs_credentials

Stores encrypted CFS account credentials.

### import_history

Stores CFS retrieval and Excel import history.

## Database requirements

-   Primary keys.
-   Foreign keys where applicable.
-   Appropriate indexes.
-   Created and updated timestamps.
-   Prepared statements.
-   Database transactions for attendance imports.
-   Duplicate detection.
-   Proper data validation.

Use a consistent date and time format.

Store timestamps using the appropriate Philippine timezone,
`Asia/Manila`.

Do not expose database credentials.

------------------------------------------------------------------------

# 13. Security and Reliability

Implement: - Secure password hashing. - Prepared SQL statements. - CSRF
protection. - Session security. - Input validation. - File upload
validation. - File size restrictions. - Secure credential encryption. -
Access control. - Safe error handling. - Secure file storage. -
Protection against unauthorized access.

Do not expose sensitive credentials or database configuration files.

------------------------------------------------------------------------

# 14. Design and User Experience

Create a professional, modern interface inspired by contemporary
productivity and finance applications.

## Design direction

-   Minimal and clean interface.
-   Modern sidebar navigation.
-   Rounded cards.
-   Subtle shadows.
-   Consistent spacing.
-   Clear typography.
-   Interactive charts.
-   Responsive tables.
-   Smooth transitions.
-   Professional color palette.

## Themes

Support both: - Dark Mode. - Light Mode.

The user must be able to switch between themes.

Save the selected theme preference.

## Responsiveness

The website should be desktop-first but fully responsive on mobile
devices.

Avoid excessive animations and unnecessary visual elements.

------------------------------------------------------------------------

# 15. Project Structure

Organize the project into reusable components and modules.

Suggested structure:

``` text
attendance-tracker/
├── assets/
│   ├── css/
│   ├── js/
│   └── images/
├── config/
│   ├── database.php
│   └── security.php
├── includes/
│   ├── auth.php
│   ├── sidebar.php
│   ├── header.php
│   └── functions.php
├── modules/
│   ├── dashboard/
│   ├── attendance/
│   ├── processor/
│   ├── cfs/
│   ├── reports/
│   ├── calendar/
│   └── settings/
├── auth/
│   ├── login.php
│   ├── signup.php
│   ├── logout.php
│   └── reset-password.php
├── automation/
│   └── cfs-browser/
├── database/
│   └── attendance_tracker.sql
├── storage/
│   ├── imports/
│   └── exports/
├── index.php
└── README.md
```

Keep sensitive configuration and downloaded files outside the public web
directory whenever possible.

------------------------------------------------------------------------

# 16. Development and Installation

The application must be compatible with a local XAMPP environment.

## Required technologies

-   PHP.
-   MySQL.
-   HTML5.
-   CSS3.
-   JavaScript.
-   Bootstrap or Tailwind CSS.
-   Chart.js for analytics.
-   PhpSpreadsheet for Excel processing and exporting.
-   A suitable PDF generation library.
-   Playwright or another suitable browser automation solution for CFS
    integration when required.

## Deliverables

Provide: 1. Complete source code. 2. MySQL database initialization file.
3. Authentication system. 4. Functional dashboard. 5. Attendance
Processor. 6. CFS integration. 7. Attendance management. 8. Cutoff
management. 9. Reporting system. 10. Settings page. 11. Installation
instructions. 12. Sample attendance Excel file. 13. Sample raw
attendance logs. 14. Documentation.

Do not leave important buttons or features as placeholders.

------------------------------------------------------------------------

# 17. Final Acceptance Criteria

The application is considered complete when the following work
correctly:

1.  User can register and log in.
2.  User can access the attendance dashboard.
3.  User can manually enter attendance.
4.  User can upload Excel or CSV files.
5.  User can paste raw attendance timestamps.
6.  User can connect a separate CFS account.
7.  User can retrieve attendance Excel files from CFS using Bio ID and
    date range.
8.  User can automatically process retrieved Excel files.
9.  Overnight attendance is correctly identified.
10. Attendance calculations are accurate.
11. Duplicate records are detected.
12. User can edit and delete attendance records.
13. Attendance is automatically grouped into the correct cutoff.
14. Cutoff summaries are accurate.
15. Reports can be exported to Excel and PDF.
16. Dark and light themes work.
17. All navigation links and buttons function correctly.
18. Data remains available after logging out and logging back in.

## Development priority

Build the system in stages.

**Priority 1.** Database and authentication.

**Priority 2.** Attendance calculation engine and overnight detection.

**Priority 3.** Attendance Processor and manual Excel imports.

**Priority 4.** CFS automatic Excel retrieval.

**Priority 5.** Attendance Records and Cutoff Management.

**Priority 6.** Dashboard, Reports, Calendar, and Settings.

Test each module before moving to the next.

The final product must be a reliable, usable attendance management
application with accurate calculations and a working CFS integration.
