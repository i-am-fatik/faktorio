import { focusPageHeading, PageHeading } from '@/components/PageHeading'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogDescription
} from '@/components/ui/dialog'
import {
  TableCaption,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
  Table
} from '@/components/ui/table'
import { useDb } from '@/lib/local-db/DbContext'
import { seenInvoicesContext } from '@/lib/local-db/seenInvoices'
import { returnAddress } from '@/lib/returnAddress'
import { trpcClient, type RouterOutputs } from '@/lib/trpcClient'
import { EmptyList } from '@/components/EmptyList'
import { MissingPage } from '@/components/MissingPage'
import { useIsPhone } from '@/hooks/useIsPhone'
import { cn } from '@/lib/utils'
import { zodResolver } from '@/lib/zodResolver'
import { isUndefined, mapValues, omitBy, pick } from 'lodash-es'
import {
  CompanyRegistry,
  explainRegistryProblem,
  fetchCompanyFromRegistry,
  isValidRegistrationNo,
  registryLabels,
  normalizeRegistrationNo,
  RegistryCompanyData
} from '@/lib/companyRegistries'

import { Link, useParams, useLocation } from 'wouter'
import { useEffect, useState, useRef, useMemo } from 'react'
import { SpinnerContainer } from '@/components/SpinnerContainer'
import { z } from 'zod/v4'
import Papa from 'papaparse'
import { readCsvRow, toCsv } from '@/lib/csv'
import { toast } from 'sonner'
import {
  UploadIcon,
  HelpCircleIcon,
  DownloadIcon,
  FileTextIcon,
  ChevronDownIcon
} from 'lucide-react'
import { contactCreateFormSchema } from 'faktorio-api/src/routers/contactCreateFormSchema'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger
} from '@/components/ui/tooltip'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Spinner } from '@/components/ui/spinner'
import { useForm, UseFormReturn } from 'react-hook-form'
import { ContactForm, optionalEmailSchema } from './ContactForm'
import { ContactFavicon } from '@/components/ContactFavicon'
import { parseContactWebsite } from '@/lib/contactWebsite'
import { chooseContact, useKeptInvoice } from '@/pages/invoice/keptInvoice'
import { createId } from '@paralleldrive/cuid2'
import { useUnmount } from 'usehooks-ts'

// Define base schema for reuse
const baseContactSchema = z.object({
  registration_no: z
    .string()
    .overwrite(normalizeRegistrationNo)
    .max(16, 'IČO může mít nejvýše 16 znaků')
    .optional(),
  vat_no: z.string().optional(),
  name: z.string().trim().min(1, 'Jméno je povinné'),
  street: z.string().optional(),
  street2: z.string().optional(),
  city: z.string().optional(),
  zip: z.string().optional(),
  country: z.string().optional(),
  main_email: optionalEmailSchema.nullish(),
  phone_number: z.string().nullish(),
  web: z
    .string()
    .trim()
    .refine((value) => !value || parseContactWebsite(value) !== null, {
      message: 'Zadejte platnou webovou adresu'
    })
    .nullish(),
  language: z.string().optional()
})

export type ContactFormSchema = z.infer<typeof baseContactSchema>

export const ContactList = () => {
  const contactsQuery = trpcClient.contacts.all.useQuery()
  const create = trpcClient.contacts.create.useMutation()
  const upsertMany = trpcClient.contacts.upsertMany.useMutation()
  const update = trpcClient.contacts.update.useMutation()

  const { localDatabase } = useDb()
  const [seen, setSeen] = useState(() => seenInvoicesContext(localDatabase))
  const deleteWithInvoices = trpcClient.contacts.deleteWithInvoices.useMutation(
    { trpc: seen }
  )
  const params = useParams()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const contactId = params.contactId

  // Query to get the invoice count for the current contact
  const invoiceCountQuery = trpcClient.contacts.getInvoiceCount.useQuery(
    {
      contactId: contactId || ''
    },
    {
      enabled: contactsQuery.data?.some(({ id }) => id === contactId) ?? false
    }
  )
  const invoiceCount = invoiceCountQuery.data || 0
  const hasInvoices = invoiceCount > 0

  const [editDialogOpen, setEditDialogOpen] = useState(false)
  const [newDialogOpen, setNewDialogOpen] = useState(false)
  const [isImporting, setIsImporting] = useState(false)

  const [showDeleteDialog, setShowDeleteDialog] = useState(false)
  const [isLoadingRegistry, setIsLoadingRegistry] = useState(false)
  const [registrySource, setRegistrySource] = useState<CompanyRegistry>('ares')
  const [_location, navigate] = useLocation()
  const keptInvoice = useKeptInvoice()

  // Memoize schema to prevent unnecessary re-computation
  const schema = useMemo(
    () =>
      baseContactSchema.extend({
        name: baseContactSchema.shape.name.refine(
          (name) => {
            return !contactsQuery.data?.find((contact) => {
              return contact.name === name && contact.id !== contactId
            })
          },
          {
            message: 'Kontakt s tímto jménem již existuje'
          }
        ),
        country: z.string().optional().default('Česká Republika')
      }),
    [contactsQuery.data, contactId]
  )

  const defaults = {
    name: '',
    street: '',
    street2: '',
    city: '',
    zip: '',
    country: 'Česká Republika',
    main_email: null,
    phone_number: null,
    web: '',
    registration_no: '',
    vat_no: '',
    language: 'cs'
  }
  // Initialize forms with memoized resolvers
  const editForm = useForm<ContactFormSchema>({
    resolver: zodResolver(schema),
    defaultValues: defaults
  })

  const newForm = useForm<ContactFormSchema>({
    resolver: zodResolver(schema),
    defaultValues: defaults
  })

  const dialogVisit = useRef(0)
  useUnmount(() => {
    dialogVisit.current += 1
  })
  const trackVisit = () => {
    const visit = dialogVisit.current
    return () => dialogVisit.current === visit
  }
  const filledFromRegistry = useRef<string[]>([])
  const handleCompanyDataFetched = (
    data: RegistryCompanyData,
    form: UseFormReturn<ContactFormSchema>
  ) => {
    if (data.registration_no !== undefined)
      form.setValue('registration_no', data.registration_no)
    if (data.name !== undefined) form.setValue('name', data.name ?? '')
    if (data.street !== undefined) form.setValue('street', data.street ?? '')
    if (data.street2 !== undefined) form.setValue('street2', data.street2 ?? '')
    if (data.city !== undefined) form.setValue('city', data.city ?? '')
    if (data.zip !== undefined) form.setValue('zip', data.zip ?? '')
    if (data.vat_no !== undefined) form.setValue('vat_no', data.vat_no ?? '')
    if (data.country !== undefined)
      form.setValue('country', data.country ?? 'Česká Republika')
  }

  const fetchRegistryData = async (form: UseFormReturn<ContactFormSchema>) => {
    const registrationNo = form.getValues('registration_no')
    if (!isValidRegistrationNo(registrySource, registrationNo)) return

    const isStillOpen = trackVisit()
    setIsLoadingRegistry(true)
    try {
      const registryData = await fetchCompanyFromRegistry(
        registrySource,
        registrationNo ?? ''
      )
      if (!isStillOpen()) return
      handleCompanyDataFetched(registryData, form)
      filledFromRegistry.current = Object.keys(
        omitBy(registryData, isUndefined)
      )
      toast.success(
        `Údaje z ${registryLabels[registrySource]} byly úspěšně načteny`
      )
    } catch (error) {
      if (!isStillOpen()) return
      console.error('Registry fetch error:', error)
      toast.error(explainRegistryProblem(registrySource, error))
    } finally {
      if (isStillOpen()) setIsLoadingRegistry(false)
    }
  }

  const openContactId = useRef<string | undefined>(undefined)
  useEffect(() => {
    const isAlreadyOpen = openContactId.current === params.contactId
    openContactId.current = contactsQuery.data && params.contactId
    if (!isAlreadyOpen) {
      dialogVisit.current += 1
      filledFromRegistry.current = []
      setIsLoadingRegistry(false)
    }
    // Only run this effect when contactId changes and we have data
    if (params.contactId && contactsQuery.data) {
      if (params.contactId === 'new') {
        if (isAlreadyOpen) {
          return
        }
        newForm.reset({
          name: '',
          street: '',
          street2: '',
          city: '',
          zip: '',
          country: 'Česká Republika',
          main_email: null,
          phone_number: null,
          web: '',
          registration_no: '',
          vat_no: '',
          language: 'cs'
        })
        setNewDialogOpen(true)
        setEditDialogOpen(false)
        return
      }

      const contact = contactsQuery.data.find(
        (contact) => contact.id === params.contactId
      )

      if (contact) {
        const keptValues = pick(
          editForm.getValues(),
          filledFromRegistry.current
        )
        editForm.reset(
          {
            ...mapValues(contact, (value) => value ?? ''),
            ...keptValues
          } as z.infer<typeof schema>,
          {
            keepDirtyValues: isAlreadyOpen
          }
        )
        setEditDialogOpen(true)
        setNewDialogOpen(false)
      }
    } else {
      // No contactId in URL, close both dialogs
      setEditDialogOpen(false)
      setNewDialogOpen(false)
      setShowDeleteDialog(false)
    }
  }, [params.contactId, contactsQuery.data, editForm, newForm])

  const focusBeforeDialog = useRef<HTMLElement | null>(null)
  const rememberFocus = () => {
    focusBeforeDialog.current = document.activeElement as HTMLElement
  }
  const returnFocus = () => {
    if (
      focusBeforeDialog.current?.isConnected &&
      focusBeforeDialog.current !== document.body
    ) {
      focusBeforeDialog.current.focus()
    } else {
      focusPageHeading()
    }
  }

  // Handle edit modal close
  const handleEditModalClose = (isOpen: boolean) => {
    setEditDialogOpen(isOpen)

    if (!isOpen) {
      // Only navigate back if we're on a contact detail page
      if (params.contactId && params.contactId !== 'new') {
        navigate('/contacts')
      }
    }
  }

  // Handle new contact modal close
  const handleNewModalClose = (isOpen: boolean) => {
    setNewDialogOpen(isOpen)

    if (!isOpen && params.contactId === 'new') {
      const next = returnAddress()
      navigate(next ?? '/contacts', { replace: next !== null })
    }
  }

  const csvFormatExample = `id,name,street,street2,city,zip,country,registration_no,vat_no,bank_account,iban,web,variable_symbol,full_name,phone,email,email_copy,private_note,type,due,currency,language
Company Ltd,123 Main St,,Prague,10000,CZ,12345678,CZ12345678,1234567890/0100,CZ123456789,https://example.com,VS123,John Doe Company Ltd,+420123456789,contact@example.com,copy@example.com,Some notes,client,14,CZK,cs`

  const handleCsvExport = () => {
    if (!contactsQuery.data || contactsQuery.data.length === 0) {
      toast.error('Žádné kontakty k exportu')
      return
    }

    // Map contacts to CSV format - spread all fields and override specific mappings
    const csvData = contactsQuery.data.map((contact) => {
      const {
        user_id: _user_id,
        created_at: _created_at,
        updated_at: _updated_at,
        default_invoice_due_in_days: _default_invoice_due_in_days,
        ...contactWithoutUserId
      } = contact
      return {
        ...contactWithoutUserId,
        phone: contact.phone_number,
        email: contact.main_email,
        due: contact.default_invoice_due_in_days ?? 14 // Default to 14 days if not set
      }
    })

    // Convert to CSV
    const csv = toCsv(csvData)

    // Create and download file
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const link = document.createElement('a')
    const url = URL.createObjectURL(blob)
    link.setAttribute('href', url)
    link.setAttribute(
      'download',
      `kontakty_${new Date().toISOString().split('T')[0]}.csv`
    )
    link.style.visibility = 'hidden'
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)

    toast.success(`Export dokončen - ${contactsQuery.data.length} kontaktů`)
  }

  const handleCsvImport = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return

    setIsImporting(true)

    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      complete: async (results) => {
        try {
          const contacts = (results.data as Record<string, string>[]).map(
            readCsvRow
          )

          // Map CSV fields to contact fields and validate with Zod schema
          const validContacts: z.infer<typeof contactCreateFormSchema>[] = []
          const invalidContacts: string[] = []

          for (const contact of contacts) {
            // Map CSV field names to database field names
            const mappedContact = {
              ...contact,
              phone_number: contact.phone || contact.phone_number,
              main_email: contact.email || contact.main_email,
              due:
                contact.due && contact.due.trim() !== ''
                  ? parseInt(contact.due, 10)
                  : undefined
            }

            // Remove system fields that shouldn't be in the create schema
            const cleanContact: Record<string, unknown> = { ...mappedContact }

            delete cleanContact.created_at
            delete cleanContact.updated_at
            delete cleanContact.user_id
            delete cleanContact.phone
            delete cleanContact.email

            // Validate with Zod schema
            const parseResult = contactCreateFormSchema.safeParse(cleanContact)

            if (parseResult.success) {
              validContacts.push(parseResult.data)
            } else {
              console.warn('Invalid contact data:', contact, parseResult.error)
              invalidContacts.push(contact.name || 'Unknown contact')
            }
          }

          if (validContacts.length === 0) {
            if (invalidContacts.length > 0) {
              toast.error(
                `Všechny kontakty mají neplatná data. Neplatné kontakty: ${invalidContacts.join(', ')}`
              )
            } else {
              toast.error('Žádné platné kontakty k importu')
            }
            setIsImporting(false)
            return
          }

          if (invalidContacts.length > 0) {
            toast.warning(
              `Některé kontakty byly přeskočeny kvůli neplatným datům: ${invalidContacts.join(', ')}`
            )
          }

          const res = await upsertMany.mutateAsync(validContacts)
          contactsQuery.refetch()
          toast.success(
            `Vytvořeno ${res.created} kontaktů, aktualizováno ${res.updated} kontaktů`
          )

          // Reset file input
          if (fileInputRef.current) {
            fileInputRef.current.value = ''
          }
        } catch (error) {
          console.error('Import failed:', error)
          toast.error('Import selhal')
        } finally {
          setIsImporting(false)
        }
      },
      error: (error) => {
        console.error('CSV parsing error:', error)
        toast.error('Chyba při parsování CSV souboru')
        setIsImporting(false)
      }
    })
  }

  // Handle form submission for updating a contact
  const handleUpdateSubmit = async (values: ContactFormSchema) => {
    const isStillOpen = trackVisit()
    await update.mutateAsync({
      ...values,
      name: values.name as string,
      id: contactId as string,
      main_email: values.main_email || null
    })
    contactsQuery.refetch()
    if (!isStillOpen()) return
    setEditDialogOpen(false)
    navigate('/contacts')
  }

  // Handle form submission for creating a new contact
  const handleCreateSubmit = async (values: ContactFormSchema) => {
    const id = createId()
    const next = returnAddress()
    const isStillOpen = trackVisit()
    await create.mutateAsync({
      ...values,
      id,
      web: values.web ?? undefined,
      main_email: values.main_email || null
    })
    const refreshed = contactsQuery.refetch()
    if (next) await refreshed
    if (!isStillOpen()) return
    focusBeforeDialog.current = null
    setNewDialogOpen(false)

    if (next) {
      chooseContact(keptInvoice, { id, language: values.language ?? 'cs' })
      navigate(next, { replace: true })
      return
    }
    navigate('/contacts')
  }

  // Wrapper functions for registry fetching
  const handleFetchRegistryEdit = () => fetchRegistryData(editForm)
  const handleFetchRegistryNew = () => fetchRegistryData(newForm)

  // Handle contact deletion
  const handleDeleteContact = async () => {
    if (contactId) {
      const isStillOpen = trackVisit()
      await deleteWithInvoices.mutateAsync({
        contactId,
        deleteInvoices: true
      })
      contactsQuery.refetch()
      deleteWithInvoices.reset()
      if (!isStillOpen()) return
      focusBeforeDialog.current = null
      setEditDialogOpen(false)
      setShowDeleteDialog(false)
      navigate('/contacts')
    }
  }

  // Show delete confirmation dialog
  const handleShowDeleteDialog = (ev: React.MouseEvent) => {
    ev.preventDefault()
    setSeen(seenInvoicesContext(localDatabase))
    setShowDeleteDialog(true)
  }

  // Handle opening the new contact dialog
  const handleAddClientClick = () => {
    // Ensure edit dialog is closed first
    setEditDialogOpen(false)
    setShowDeleteDialog(false)

    newForm.reset({
      name: '',
      street: '',
      street2: '',
      city: '',
      zip: '',
      country: '',
      main_email: null,
      phone_number: null,
      web: '',
      registration_no: '',
      vat_no: '',
      language: 'cs'
    })
    navigate('/contacts/new')
  }

  const title = !contactId
    ? 'Kontakty'
    : contactId === 'new'
      ? 'Nový kontakt'
      : 'Editace kontaktu'
  const isMissing =
    contactId &&
    contactId !== 'new' &&
    contactsQuery.data?.every(({ id }) => id !== contactId)
  const isBeingDeleted =
    deleteWithInvoices.isPending || deleteWithInvoices.isSuccess
  if (isMissing && !isBeingDeleted) {
    return (
      <MissingPage
        title="Kontakt neexistuje"
        href="/contacts"
        offer="Přejít na kontakty"
      />
    )
  }

  return (
    <div>
      <PageHeading title={title} className="mb-4">
        Kontakty
      </PageHeading>
      <input
        type="file"
        ref={fileInputRef}
        accept=".csv"
        className="hidden"
        onChange={handleCsvImport}
        disabled={isImporting}
      />
      {/* Add Client Button - Outside of dialogs */}
      <div
        className={cn(
          'flex gap-2 mb-4',
          !contactsQuery.data?.length && 'hidden'
        )}
      >
        <Button variant={'default'} onClick={handleAddClientClick}>
          Nový kontakt
        </Button>
        <div className="relative flex items-end ml-auto">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" disabled={isImporting}>
                <UploadIcon className="mr-2 h-4 w-4" />
                {isImporting ? 'Importuji...' : 'CSV'}
                <ChevronDownIcon className="ml-2 h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem onClick={() => fileInputRef.current?.click()}>
                <UploadIcon className="mr-2 h-4 w-4" />
                Import CSV
              </DropdownMenuItem>
              <DropdownMenuItem onClick={handleCsvExport}>
                <DownloadIcon className="mr-2 h-4 w-4" />
                Export CSV
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="ml-1"
                  aria-label="Nápověda k CSV formátu"
                >
                  <HelpCircleIcon className="h-4 w-4" aria-hidden="true" />
                </Button>
              </TooltipTrigger>
              <TooltipContent className="max-w-md">
                <div>
                  <p className="font-semibold mb-1">CSV formát:</p>
                  <p className="mb-2">
                    Soubor musí obsahovat hlavičku s názvy sloupců. Povinné pole
                    je pouze "name".
                  </p>
                  <p className="text-xs font-mono bg-muted p-2 rounded whitespace-pre-wrap overflow-x-auto">
                    {csvFormatExample}
                  </p>
                </div>
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>
      </div>

      {/* Edit Contact Dialog - Conditionally rendered */}
      {editDialogOpen && (
        <Dialog open={editDialogOpen} onOpenChange={handleEditModalClose}>
          <DialogContent
            className="max-w-5xl overflow-y-auto max-h-screen"
            onOpenAutoFocus={rememberFocus}
            onCloseAutoFocus={returnFocus}
          >
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
            </DialogHeader>

            <ContactForm
              form={editForm}
              onSubmit={handleUpdateSubmit}
              isEdit={true}
              handleShowDeleteDialog={handleShowDeleteDialog}
              isLoadingRegistry={isLoadingRegistry}
              onFetchRegistry={handleFetchRegistryEdit}
              registrySource={registrySource}
              onRegistrySourceChange={setRegistrySource}
            />
          </DialogContent>
        </Dialog>
      )}

      {/* Delete Dialog - Conditionally rendered */}
      {showDeleteDialog && (
        <Dialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
          <DialogContent className="sm:max-w-[425px]">
            <DialogHeader>
              <DialogTitle>
                Opravdu chcete smazat kontakt{' '}
                <strong>{editForm.getValues('name')}</strong>?
              </DialogTitle>
              {hasInvoices && (
                <DialogDescription className="pt-2 text-danger">
                  Budou smazány také všechny faktury ({invoiceCount}) spojené s
                  tímto kontaktem!
                </DialogDescription>
              )}
            </DialogHeader>

            <DialogFooter className="gap-2">
              <Button
                variant="outline"
                onClick={() => setShowDeleteDialog(false)}
              >
                Zrušit
              </Button>

              <Button
                className="flex items-center gap-2"
                variant="destructive"
                onClick={handleDeleteContact}
              >
                {deleteWithInvoices.isPending && <Spinner />}
                Smazat
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {/* New Contact Dialog - Conditionally rendered */}
      {newDialogOpen && (
        <Dialog open={newDialogOpen} onOpenChange={handleNewModalClose}>
          <DialogContent
            className="max-w-5xl overflow-y-auto max-h-screen"
            onOpenAutoFocus={rememberFocus}
            onCloseAutoFocus={returnFocus}
          >
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
            </DialogHeader>

            <ContactForm
              form={newForm}
              onSubmit={handleCreateSubmit}
              isEdit={false}
              isLoadingRegistry={isLoadingRegistry}
              onFetchRegistry={handleFetchRegistryNew}
              registrySource={registrySource}
              onRegistrySourceChange={setRegistrySource}
            />
          </DialogContent>
        </Dialog>
      )}

      <SpinnerContainer loading={contactsQuery.isLoading}>
        {contactsQuery.isLoadingError ? (
          <EmptyList text="Kontakty se nepodařilo načíst.">
            <Button onClick={() => contactsQuery.refetch()}>
              Zkusit znovu
            </Button>
          </EmptyList>
        ) : contactsQuery.data?.length === 0 ? (
          <EmptyList text="Zatím tu nejsou žádné kontakty. Kontakt je odběratel, kterému vystavujete faktury.">
            <Button onClick={handleAddClientClick}>Nový kontakt</Button>
            <Button
              variant="ghost"
              disabled={isImporting}
              onClick={() => fileInputRef.current?.click()}
            >
              {isImporting ? 'Importuji...' : 'Importovat z CSV'}
            </Button>
          </EmptyList>
        ) : (
          <ContactRecords contacts={contactsQuery.data ?? []} />
        )}
      </SpinnerContainer>
    </div>
  )
}

type Contact = RouterOutputs['contacts']['all'][number]

const addressOf = ({ street, city }: Contact) =>
  [street, city].filter(Boolean).join(', ')

const ContactLink = ({ contact }: { contact: Contact }) => (
  <Link
    href={`/contacts/${contact.id}`}
    className="inline-flex max-w-full items-center gap-2 max-md:min-h-11 max-md:text-lg max-md:font-semibold"
  >
    <ContactFavicon website={contact.web} />
    <span className="break-words">{contact.name}</span>
  </Link>
)

const ContactInvoicesLink = ({ contact }: { contact: Contact }) => (
  <Link
    href={`/invoices?${new URLSearchParams({ contactId: contact.id })}`}
    aria-label={`Faktury pro ${contact.name}`}
    className="inline-flex items-center gap-1 whitespace-nowrap text-primary underline-offset-4 hover:underline max-md:min-h-11"
  >
    <FileTextIcon className="h-4 w-4" />
    Zobrazit faktury
  </Link>
)

const ContactRecords = ({ contacts }: { contacts: Contact[] }) => {
  const isPhone = useIsPhone()
  if (isPhone) {
    return (
      <ul className="list-none space-y-3">
        {contacts.map((contact) => (
          <li
            key={contact.id}
            className="rounded-xl border border-line bg-surface p-4 shadow-sm"
          >
            <ContactLink contact={contact} />
            <dl className="text-sm">
              {[
                ['Adresa', addressOf(contact)],
                ['Email', contact.main_email],
                ['IČO', contact.registration_no],
                ['DIČ', contact.vat_no]
              ].map(
                ([label, value]) =>
                  value && (
                    <div key={label} className="flex gap-3 py-0.5">
                      <dt className="w-14 shrink-0 text-fg-muted">{label}</dt>
                      <dd className="break-words">{value}</dd>
                    </div>
                  )
              )}
            </dl>
            <ContactInvoicesLink contact={contact} />
          </li>
        ))}
      </ul>
    )
  }
  return (
    <Table>
      {contacts.length > 1 && (
        <TableCaption>Celkem {contacts.length}</TableCaption>
      )}
      <TableHeader>
        <TableRow>
          <TableHead>Jméno</TableHead>
          <TableHead>Adresa</TableHead>
          <TableHead>Email</TableHead>
          <TableHead>IČO</TableHead>
          <TableHead>DIČ</TableHead>
          <TableHead className="text-right">Faktury</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {contacts.map((contact) => (
          <TableRow key={contact.id}>
            <TableCell className="font-medium">
              <ContactLink contact={contact} />
            </TableCell>
            <TableCell>{addressOf(contact)}</TableCell>
            <TableCell>{contact.main_email}</TableCell>
            <TableCell>{contact.registration_no}</TableCell>
            <TableCell className="text-right">{contact.vat_no}</TableCell>
            <TableCell className="text-right">
              <ContactInvoicesLink contact={contact} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
