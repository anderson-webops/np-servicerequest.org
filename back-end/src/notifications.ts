import { randomBytes } from 'node:crypto'
import { chmod, mkdir, writeFile } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import { env } from 'node:process'

import { isEmailAddress } from './contact.js'

let hasWarnedAboutEmailConfig = false

function parseBooleanFlag(value: string | undefined) {
  return value === '1' || value === 'true' || value === 'yes' || value === 'on'
}

function isProductionEnvironment() {
  return env.NODE_ENV === 'production'
}

function getEmailSettings() {
  const configuredPublicUrl = env.BOARD_PUBLIC_WEB_URL || 'https://np-servicerequest.org'
  const publicWebUrl = new URL(configuredPublicUrl)

  if (!['http:', 'https:'].includes(publicWebUrl.protocol))
    throw new Error('BOARD_PUBLIC_WEB_URL must use http or https.')

  if (publicWebUrl.username || publicWebUrl.password)
    throw new Error('BOARD_PUBLIC_WEB_URL must not contain credentials.')

  if (isProductionEnvironment() && publicWebUrl.protocol !== 'https:')
    throw new Error('BOARD_PUBLIC_WEB_URL must use https in production.')

  const port = Number(env.SMTP_PORT || 587)

  if (!Number.isInteger(port) || port < 1 || port > 65_535)
    throw new Error('SMTP_PORT must be an integer from 1 through 65535.')

  return {
    from: env.BOARD_NOTIFICATION_EMAIL_FROM || env.SMTP_USER || 'no-reply@np-servicerequest.local',
    host: env.SMTP_HOST,
    managementEnabled: env.ENABLE_BOARD_MANAGEMENT_EMAILS == null ? true : parseBooleanFlag(env.ENABLE_BOARD_MANAGEMENT_EMAILS),
    pass: env.SMTP_PASS,
    publicWebUrl: publicWebUrl.toString(),
    port,
    notificationsEnabled: parseBooleanFlag(env.ENABLE_BOARD_EMAIL_NOTIFICATIONS),
    replyNotificationsEnabled: env.ENABLE_BOARD_REPLY_NOTIFICATION_EMAILS == null ? true : parseBooleanFlag(env.ENABLE_BOARD_REPLY_NOTIFICATION_EMAILS),
    secure: parseBooleanFlag(env.SMTP_SECURE),
    to: env.BOARD_NOTIFICATION_EMAIL_TO || 'servicerequest@jacobdanderson.net',
    user: env.SMTP_USER,
  }
}

export function canEmailBoardReplies() {
  try {
    const settings = getEmailSettings()
    if (!settings.replyNotificationsEnabled)
      return false

    const captureDirectory = env.BOARD_EMAIL_CAPTURE_DIR?.trim()
    if (captureDirectory)
      return !isProductionEnvironment() && isAbsolute(captureDirectory)

    return Boolean(settings.host && settings.user && settings.pass)
  }
  catch {
    return false
  }
}

function buildPublicBoardItemUrl(itemId: string) {
  const settings = getEmailSettings()
  const itemUrl = new URL(`/posts/${encodeURIComponent(itemId)}`, settings.publicWebUrl)
  return itemUrl
}

async function deliverMessage(input: { subject: string, text: string, to: string }) {
  const settings = getEmailSettings()
  const captureDirectory = env.BOARD_EMAIL_CAPTURE_DIR?.trim()

  if (captureDirectory) {
    if (isProductionEnvironment())
      throw new Error('BOARD_EMAIL_CAPTURE_DIR is available only to synthetic non-production tests.')
    if (!isAbsolute(captureDirectory))
      throw new Error('BOARD_EMAIL_CAPTURE_DIR must be an absolute path.')

    const filePath = resolve(
      captureDirectory,
      `${new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-')}-${randomBytes(12).toString('hex')}.json`,
    )

    await mkdir(captureDirectory, { mode: 0o700, recursive: true })
    await chmod(captureDirectory, 0o700)
    await writeFile(filePath, `${JSON.stringify({
      ...input,
      subject: sanitizeEmailSubject(input.subject),
      createdAt: new Date().toISOString(),
    }, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    })
    return
  }

  if (!settings.host || !settings.user || !settings.pass) {
    if (isProductionEnvironment() && !hasWarnedAboutEmailConfig) {
      console.warn('Board email delivery is enabled, but SMTP credentials are incomplete.')
      hasWarnedAboutEmailConfig = true
    }

    return
  }

  const nodemailer = await import('nodemailer')
  const transporter = nodemailer.createTransport({
    auth: {
      pass: settings.pass,
      user: settings.user,
    },
    host: settings.host,
    port: settings.port,
    connectionTimeout: 10_000,
    disableFileAccess: true,
    disableUrlAccess: true,
    greetingTimeout: 10_000,
    requireTLS: !settings.secure && settings.port !== 465,
    secure: settings.secure || settings.port === 465,
    socketTimeout: 15_000,
    tls: {
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true,
      servername: settings.host,
    },
  })

  await transporter.sendMail({
    disableFileAccess: true,
    disableUrlAccess: true,
    from: settings.from,
    subject: sanitizeEmailSubject(input.subject),
    text: input.text,
    to: input.to,
  })
}

function sanitizeEmailSubject(value: string) {
  return value.replaceAll(/[\r\n]+/g, ' ').replaceAll(/\s+/g, ' ').trim().slice(0, 200)
}

export async function sendBoardItemNotificationEmail(input: {
  authorName: string
  contact: string
  context: Array<{ label: string, value: string }>
  createdAt: string
  itemId: string
  kindLabel: string
  summary: string
  title: string
}) {
  const settings = getEmailSettings()

  if (!settings.notificationsEnabled)
    return

  const contextBlock = input.context.map(line => `${line.label}: ${line.value}`).join('\n')
  const body = [
    'A new board item was created.',
    '',
    `Kind: ${input.kindLabel}`,
    `Title: ${input.title}`,
    `Author: ${input.authorName}`,
    `Contact: ${input.contact}`,
    `Created: ${input.createdAt}`,
    `Board ID: ${input.itemId}`,
    `Public URL: ${buildPublicBoardItemUrl(input.itemId).toString()}`,
    '',
    'Summary:',
    input.summary,
    '',
    'Details:',
    contextBlock || '(none)',
  ].join('\n')

  await deliverMessage({
    subject: `[Board] ${input.kindLabel}: ${input.title}`,
    text: body,
    to: settings.to,
  })
}

export async function sendBoardInteractionNotificationEmail(input: {
  authorName: string
  contact: string
  createdAt: string
  itemId: string
  itemTitle: string
  message: string
}) {
  const settings = getEmailSettings()

  if (!settings.notificationsEnabled)
    return

  const body = [
    'A new board interaction was posted.',
    '',
    `Item: ${input.itemTitle}`,
    `Board ID: ${input.itemId}`,
    `Public URL: ${buildPublicBoardItemUrl(input.itemId).toString()}`,
    `Author: ${input.authorName}`,
    `Contact: ${input.contact}`,
    `Created: ${input.createdAt}`,
    '',
    'Message:',
    input.message,
  ].join('\n')

  await deliverMessage({
    subject: `[Board Reply] ${input.itemTitle}`,
    text: body,
    to: settings.to,
  })
}

export async function sendBoardOwnerReplyNotificationEmail(input: {
  authorName: string
  contact: string
  createdAt: string
  itemId: string
  itemTitle: string
  message: string
  recipientEmail: string
}) {
  const settings = getEmailSettings()

  if (!settings.replyNotificationsEnabled || !isEmailAddress(input.recipientEmail))
    return

  const body = [
    'Someone replied to your board post.',
    '',
    `Item: ${input.itemTitle}`,
    `Board ID: ${input.itemId}`,
    `Public URL: ${buildPublicBoardItemUrl(input.itemId).toString()}`,
    `Reply author: ${input.authorName}`,
    `Reply contact: ${input.contact}`,
    `Created: ${input.createdAt}`,
    '',
    'Message:',
    input.message,
  ].join('\n')

  await deliverMessage({
    subject: `[Board Reply For You] ${input.itemTitle}`,
    text: body,
    to: input.recipientEmail,
  })
}

export async function sendBoardItemManagementLinkEmail(input: {
  itemId: string
  managementToken: string
  recipientEmail: string
  title: string
}) {
  const settings = getEmailSettings()

  if (!settings.managementEnabled || !isEmailAddress(input.recipientEmail))
    return

  const manageUrl = new URL(`/posts/${encodeURIComponent(input.itemId)}`, settings.publicWebUrl)
  manageUrl.hash = new URLSearchParams({
    manageItem: input.itemId,
    manageToken: input.managementToken,
  }).toString()

  const body = [
    'You posted a request on np-servicerequest.org.',
    '',
    `Title: ${input.title}`,
    `Board ID: ${input.itemId}`,
    '',
    'Use this link if you need to manage or delete the post later from another browser or device:',
    manageUrl.toString(),
    '',
    'If you did not create this post, you can ignore this email.',
  ].join('\n')

  await deliverMessage({
    subject: `[Board Manage] ${input.title}`,
    text: body,
    to: input.recipientEmail,
  })
}
