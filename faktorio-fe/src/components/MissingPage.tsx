import { PageHeading } from './PageHeading'
import { ButtonLink } from './ui/link'

export const MissingPage = ({
  title,
  href,
  offer
}: {
  title: string
  href: string
  offer: string
}) => (
  <div className="m-4 space-y-4">
    <PageHeading title={title} />
    <ButtonLink href={href} variant="default">
      {offer}
    </ButtonLink>
  </div>
)
